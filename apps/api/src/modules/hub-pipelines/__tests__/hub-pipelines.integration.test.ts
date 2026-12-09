import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { eq } from "@hexlode/database";
import { db } from "@hexlode/database/client";
import { hubNode, hubPipeline, hubStar, user } from "@hexlode/database/schema";
import { assertNoSensitiveFields, expectExactKeys, requireResponseRecord } from "@hexlode/testing/assertions";

import type { TestApp, TestPerson } from "../../../__tests__/harness";
import {
  apiKeyFor,
  AUTHOR_KEYS,
  call,
  createTestApp,
  ERROR_BODY_KEYS,
  ERROR_KEYS,
  PIPELINE_KEYS,
  PIPELINE_SUMMARY_KEYS,
  pipelineFile,
  readJson,
  signedInPerson,
} from "../../../__tests__/harness";

let app: TestApp;

beforeAll(() => {
  app = createTestApp();
});

interface PublishOptions {
  title?: string;
  description?: string;
  visibility?: "public" | "unlisted";
  pipeline?: Record<string, unknown>;
}

async function publish(person: TestPerson, options: PublishOptions = {}) {
  const response = await call(app, "/v1/hub/pipelines", {
    method: "POST",
    cookie: person.cookie,
    json: {
      title: options.title ?? "Shrink for the web",
      description: options.description ?? "Resizes to 1200 wide and saves WebP.",
      visibility: options.visibility ?? "public",
      pipeline: options.pipeline ?? pipelineFile(),
    },
  });
  expect(response.status).toBe(201);
  return readJson(response);
}

/** A custom node in the Hub, written straight to the table so these tests do not depend on uploads. */
async function publishedNode(owner: TestPerson, options: { archived?: boolean } = {}) {
  const module = new TextEncoder().encode(`node ${crypto.randomUUID()}`);
  const sha256 = createHash("sha256").update(module).digest("hex");
  await db.insert(hubNode).values({
    sha256,
    ownerId: owner.id,
    name: "Posterize",
    version: "1.0.0",
    manifest: { name: "Posterize", version: "1.0.0", description: "", settings: { type: "object", properties: {} } },
    sizeBytes: module.byteLength,
    module,
    archivedAt: options.archived ? new Date() : null,
  });
  return sha256;
}

/** Files, a custom node and Output, listing the custom node in `requires`. */
function customNodeFile(sha256: string, requires: { id: string; sha256: string }[] = [{ id: "posterize", sha256 }]) {
  return pipelineFile({
    pipeline: {
      nodes: [
        { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
        { id: "posterize", type: `custom:${sha256}`, settings: { levels: 4 }, position: { x: 240, y: 0 } },
        { id: "output", type: "output", settings: {}, position: { x: 480, y: 0 } },
      ],
      connections: [
        { id: "c1", source: "files", sourcePort: "out", target: "posterize" },
        { id: "c2", source: "posterize", sourcePort: "out", target: "output" },
      ],
    },
    requires: { customNodes: requires },
  });
}

async function rowOf(slug: string) {
  const [row] = await db.select().from(hubPipeline).where(eq(hubPipeline.slug, slug));
  return row;
}

/** The random part of a slug, after its last hyphen. */
function suffixOf(slug: unknown) {
  return String(slug).slice(String(slug).lastIndexOf("-") + 1);
}

function expectPipelineShape(body: Record<string, unknown>) {
  expectExactKeys(body, PIPELINE_KEYS);
  expectExactKeys(requireResponseRecord(body.owner), AUTHOR_KEYS);
  assertNoSensitiveFields(body);
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await readJson(response);
  expectExactKeys(body, ERROR_KEYS);
  const error = requireResponseRecord(body.error);
  expect(Object.keys(error).every((key) => [...ERROR_BODY_KEYS, "details"].includes(key))).toBe(true);
  expect(error.code).toBe(code);
  return error;
}

async function publishResponse(person: TestPerson, pipeline: unknown) {
  return call(app, "/v1/hub/pipelines", {
    method: "POST",
    cookie: person.cookie,
    json: { title: "Checked", pipeline },
  });
}

describe("POST /v1/hub/pipelines", () => {
  it("publishes a tool for a signed-in caller and keeps the whole file, pins included", async () => {
    const owner = await signedInPerson("Ada");
    const tool = {
      title: "Shrink",
      description: "Pick a width.",
      pinned: [{ node: "resize", setting: "width", label: "Width" }],
    };
    const file = pipelineFile({ tool });
    const body = await publish(owner, { title: "Sharpen & Shrink", pipeline: file });

    expectPipelineShape(body);
    expect(body).toMatchObject({
      title: "Sharpen & Shrink",
      visibility: "public",
      isTool: true,
      nodeCount: 3,
      starCount: 0,
      owner: { id: owner.id, name: "Ada" },
      forkedFrom: null,
      starredByMe: false,
      archivedAt: null,
    });
    expect(body.pipeline).toEqual(file);
    expect(body.slug).toMatch(/^sharpen-shrink-[a-z0-9]{6}$/);
    const row = await rowOf(String(body.slug));
    expect(row?.ownerId).toBe(owner.id);
    expect(row?.pipeline).toEqual(file);
    expect(row).not.toHaveProperty("tool");
  });

  it("migrates a version 1 file and stores it as the current version", async () => {
    const owner = await signedInPerson();
    const body = await publish(owner, { pipeline: pipelineFile({ version: 1 }) });
    expect(body.pipeline).toEqual(pipelineFile());
    expect((await rowOf(String(body.slug)))?.pipeline).toMatchObject({ format: "hexlode-pipeline", version: 2 });
  });

  it("stores only what the format knows, dropping unknown fields inside the file", async () => {
    const owner = await signedInPerson();
    const file = pipelineFile();
    const [first, ...rest] = file.pipeline.nodes;
    const noisy = { ...file, pipeline: { ...file.pipeline, nodes: [{ ...first, label: "extra" }, ...rest] } };
    const body = await publish(owner, { pipeline: noisy });
    expect(body.pipeline).toEqual(file);
  });

  it("refuses files the format refuses, with the reason, and writes nothing", async () => {
    const owner = await signedInPerson();
    const before = await db.$count(hubPipeline);
    const file = pipelineFile();
    const [files, resize, output] = file.pipeline.nodes;
    const refused: [reason: string, pipeline: unknown][] = [
      [
        "unknown_nodes",
        { ...file, pipeline: { ...file.pipeline, nodes: [files, { ...resize, type: "teleport" }, output] } },
      ],
      [
        "invalid_settings",
        { ...file, pipeline: { ...file.pipeline, nodes: [files, { ...resize, settings: { width: -5 } }, output] } },
      ],
      [
        "unknown_port",
        {
          ...file,
          pipeline: {
            ...file.pipeline,
            connections: [{ id: "c1", source: "files", sourcePort: "image", target: "resize" }],
          },
        },
      ],
      [
        "missing_node",
        {
          ...file,
          pipeline: {
            ...file.pipeline,
            connections: [{ id: "c1", source: "ghost", sourcePort: "out", target: "resize" }],
          },
        },
      ],
      [
        "loop",
        {
          ...file,
          pipeline: {
            ...file.pipeline,
            connections: [
              ...file.pipeline.connections,
              { id: "c3", source: "output", sourcePort: "out", target: "resize" },
            ],
          },
        },
      ],
      ["invalid_pin", pipelineFile({ tool: { title: "Shrink", pinned: [{ node: "resize", setting: "colour" }] } })],
      ["invalid_pin", pipelineFile({ tool: { title: "Shrink", pinned: [{ node: "ghost", setting: "width" }] } })],
      ["unlisted_custom_node", customNodeFile("c".repeat(64), [])],
    ];
    for (const [reason, pipeline] of refused) {
      const error = await expectError(await publishResponse(owner, pipeline), 400, "INVALID_PIPELINE");
      expect(error.details).toEqual({ reason });
    }
    expect(await db.$count(hubPipeline)).toBe(before);
  });

  it("publishes a pipeline whose custom nodes are in the Hub, archived ones included", async () => {
    const owner = await signedInPerson();
    const author = await signedInPerson();
    for (const archived of [false, true]) {
      const sha256 = await publishedNode(author, { archived });
      const body = await publish(owner, { pipeline: customNodeFile(sha256) });
      expect(body.pipeline).toEqual(customNodeFile(sha256));
      expect(body.nodeCount).toBe(3);
    }
  });

  it("refuses a pipeline that needs a custom node the Hub does not have, and writes nothing", async () => {
    const owner = await signedInPerson();
    const known = await publishedNode(owner);
    const unknown = "d".repeat(64);
    const before = await db.$count(hubPipeline);
    await expectError(await publishResponse(owner, customNodeFile(unknown)), 400, "UNKNOWN_CUSTOM_NODE");
    const both = customNodeFile(known, [
      { id: "posterize", sha256: known },
      { id: "unused", sha256: unknown },
    ]);
    await expectError(await publishResponse(owner, both), 400, "UNKNOWN_CUSTOM_NODE");
    expect(await db.$count(hubPipeline)).toBe(before);
  });

  it("publishes with an API key", async () => {
    const owner = await signedInPerson();
    const key = await apiKeyFor(app, owner);
    const response = await call(app, "/v1/hub/pipelines", {
      method: "POST",
      apiKey: key,
      json: { title: "From the CLI", pipeline: pipelineFile() },
    });
    expect(response.status).toBe(201);
    expect((await readJson(response)).owner).toEqual({ id: owner.id, name: owner.name });
  });

  it("refuses anonymous callers and writes nothing", async () => {
    const before = await db.$count(hubPipeline);
    const response = await call(app, "/v1/hub/pipelines", {
      method: "POST",
      json: { title: "Nope", pipeline: pipelineFile() },
    });
    await expectError(response, 401, "UNAUTHORIZED");
    expect(await db.$count(hubPipeline)).toBe(before);
  });

  it("refuses an invalid API key instead of treating the caller as anonymous", async () => {
    const response = await call(app, "/v1/hub/pipelines", {
      method: "POST",
      apiKey: `hxl_${"x".repeat(64)}`,
      json: { title: "Nope", pipeline: pipelineFile() },
    });
    await expectError(response, 401, "UNAUTHORIZED");
  });

  it("rejects malformed pipeline files and unknown fields and writes nothing", async () => {
    const owner = await signedInPerson();
    const before = await db.$count(hubPipeline);
    const { pipeline: graph, ...envelope } = pipelineFile();
    const badFiles = [
      pipelineFile({ format: "something-else" }),
      pipelineFile({ version: 3 }),
      // The shape the Hub stored before it kept `.hexlode` files as they are.
      { ...envelope, nodes: graph.nodes, connections: graph.connections },
      pipelineFile({ pipeline: { nodes: graph.nodes } }),
    ];
    for (const pipeline of badFiles) {
      const response = await call(app, "/v1/hub/pipelines", {
        method: "POST",
        cookie: owner.cookie,
        json: { title: "Bad", pipeline },
      });
      await expectError(response, 400, "VALIDATION_FAILED");
    }
    const withExtra = await call(app, "/v1/hub/pipelines", {
      method: "POST",
      cookie: owner.cookie,
      json: { title: "Bad", pipeline: pipelineFile(), ownerId: "someone-else" },
    });
    await expectError(withExtra, 400, "VALIDATION_FAILED");
    expect(await db.$count(hubPipeline)).toBe(before);
  });
});

describe("GET /v1/hub/pipelines/{slug}", () => {
  it("returns public and unlisted pipelines to anyone, with the file", async () => {
    const owner = await signedInPerson();
    for (const visibility of ["public", "unlisted"] as const) {
      const published = await publish(owner, { visibility });
      const response = await call(app, `/v1/hub/pipelines/${String(published.slug)}`);
      expect(response.status).toBe(200);
      const body = await readJson(response);
      expectPipelineShape(body);
      expect(body.pipeline).toEqual(pipelineFile());
      expect(body.visibility).toBe(visibility);
      expect(body.nodeCount).toBe(3);
    }
  });

  it("hides archived pipelines from everyone but their owner", async () => {
    const owner = await signedInPerson();
    const stranger = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    expect(
      (await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie })).status,
    ).toBe(200);

    await expectError(await call(app, `/v1/hub/pipelines/${slug}`), 404, "NOT_FOUND");
    await expectError(await call(app, `/v1/hub/pipelines/${slug}`, { cookie: stranger.cookie }), 404, "NOT_FOUND");
    const own = await call(app, `/v1/hub/pipelines/${slug}`, { cookie: owner.cookie });
    expect(own.status).toBe(200);
    expect((await readJson(own)).archivedAt).toEqual(expect.any(String));
  });

  it("answers 404 for unknown slugs and 400 for malformed ones", async () => {
    await expectError(await call(app, "/v1/hub/pipelines/does-not-exist-abcdef"), 404, "NOT_FOUND");
    await expectError(await call(app, "/v1/hub/pipelines/Not_A_Slug"), 400, "VALIDATION_FAILED");
  });
});

describe("GET /v1/hub/pipelines", () => {
  it("lists only public, unarchived pipelines, with exact keys", async () => {
    const owner = await signedInPerson();
    const marker = `marker${crypto.randomUUID().slice(0, 8)}`;
    const visible = await publish(owner, { title: `${marker} public` });
    await publish(owner, { title: `${marker} unlisted`, visibility: "unlisted" });
    const archived = await publish(owner, { title: `${marker} archived` });
    await call(app, `/v1/hub/pipelines/${String(archived.slug)}/archive`, { method: "POST", cookie: owner.cookie });

    const response = await call(app, `/v1/hub/pipelines?q=${marker}`);
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expectExactKeys(body, ["items", "nextCursor"]);
    const items = body.items as Record<string, unknown>[];
    expect(items.map((item) => item.slug)).toEqual([visible.slug]);
    for (const item of items) {
      expectExactKeys(item, PIPELINE_SUMMARY_KEYS);
      assertNoSensitiveFields(item);
    }
    expect(items[0]).toMatchObject({ nodeCount: 3, isTool: false });
  });

  it("counts the nodes of each file and tells tools apart", async () => {
    const owner = await signedInPerson();
    const marker = `count${crypto.randomUUID().slice(0, 8)}`;
    const file = pipelineFile();
    const [files, , output] = file.pipeline.nodes;
    const short = {
      ...file,
      pipeline: {
        nodes: [files, output],
        connections: [{ id: "c1", source: "files", sourcePort: "out", target: "output" }],
      },
    };
    await publish(owner, { title: `${marker} short`, pipeline: short });
    await publish(owner, {
      title: `${marker} tool`,
      pipeline: pipelineFile({ tool: { title: "Shrink", pinned: [] } }),
    });

    const body = await readJson(await call(app, `/v1/hub/pipelines?q=${marker}`));
    const items = body.items as { title: string; nodeCount: number; isTool: boolean }[];
    expect(items.map(({ title, nodeCount, isTool }) => ({ title, nodeCount, isTool }))).toEqual([
      { title: `${marker} tool`, nodeCount: 3, isTool: true },
      { title: `${marker} short`, nodeCount: 2, isTool: false },
    ]);
  });

  it("lists the caller's own pipelines, archived and unlisted included, with scope=mine", async () => {
    const owner = await signedInPerson();
    const other = await signedInPerson();
    await publish(owner, { visibility: "unlisted" });
    await publish(other);
    const response = await call(app, "/v1/hub/pipelines?scope=mine", { cookie: owner.cookie });
    const items = (await readJson(response)).items as { owner: { id: string } }[];
    expect(items).toHaveLength(1);
    expect(items.every((item) => item.owner.id === owner.id)).toBe(true);
    await expectError(await call(app, "/v1/hub/pipelines?scope=mine"), 401, "UNAUTHORIZED");
  });

  it("pages through results with the cursor, newest first, without repeats", async () => {
    const owner = await signedInPerson();
    const marker = `page${crypto.randomUUID().slice(0, 8)}`;
    const slugs: unknown[] = [];
    for (let index = 0; index < 5; index += 1) slugs.push((await publish(owner, { title: `${marker} ${index}` })).slug);

    const seen: unknown[] = [];
    let cursor: string | null = null;
    do {
      const query: string = `/v1/hub/pipelines?q=${marker}&limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const body = await readJson(await call(app, query));
      seen.push(...(body.items as { slug: string }[]).map((item) => item.slug));
      cursor = body.nextCursor as string | null;
    } while (cursor);
    expect(seen).toEqual([...slugs].toReversed());
  });

  it("sorts by stars", async () => {
    const owner = await signedInPerson();
    const fan = await signedInPerson();
    const marker = `stars${crypto.randomUUID().slice(0, 8)}`;
    const quiet = await publish(owner, { title: `${marker} quiet` });
    const loved = await publish(owner, { title: `${marker} loved` });
    await call(app, `/v1/hub/pipelines/${String(quiet.slug)}/star`, { method: "PUT", cookie: fan.cookie });
    await call(app, `/v1/hub/pipelines/${String(loved.slug)}/star`, { method: "PUT", cookie: fan.cookie });
    await call(app, `/v1/hub/pipelines/${String(loved.slug)}/star`, { method: "PUT", cookie: owner.cookie });

    const body = await readJson(await call(app, `/v1/hub/pipelines?q=${marker}&sort=stars`));
    expect((body.items as { slug: string }[]).map((item) => item.slug)).toEqual([loved.slug, quiet.slug]);
  });

  it("rejects unknown query parameters and tampered cursors", async () => {
    await expectError(await call(app, "/v1/hub/pipelines?owner=x"), 400, "VALIDATION_FAILED");
    await expectError(await call(app, "/v1/hub/pipelines?limit=51"), 400, "VALIDATION_FAILED");
    await expectError(await call(app, "/v1/hub/pipelines?cursor=bm90LWpzb24"), 400, "INVALID_CURSOR");
  });
});

describe("PATCH /v1/hub/pipelines/{slug}", () => {
  it("lets the owner change the title, visibility and file", async () => {
    const owner = await signedInPerson();
    const published = await publish(owner);
    const response = await call(app, `/v1/hub/pipelines/${String(published.slug)}`, {
      method: "PATCH",
      cookie: owner.cookie,
      json: { title: "Renamed", visibility: "unlisted", pipeline: pipelineFile({ name: "Renamed" }) },
    });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expectPipelineShape(body);
    expect(body).toMatchObject({ title: "Renamed", visibility: "unlisted", slug: published.slug });
    expect((await rowOf(String(published.slug)))?.pipeline).toMatchObject({ name: "Renamed" });
  });

  it("checks a new file like a publish and keeps the old one when it is refused", async () => {
    const owner = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    const before = await rowOf(slug);
    const badPin = pipelineFile({ tool: { title: "Shrink", pinned: [{ node: "files", setting: "width" }] } });
    const error = await expectError(
      await call(app, `/v1/hub/pipelines/${slug}`, {
        method: "PATCH",
        cookie: owner.cookie,
        json: { pipeline: badPin },
      }),
      400,
      "INVALID_PIPELINE",
    );
    expect(error.details).toEqual({ reason: "invalid_pin" });
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}`, {
        method: "PATCH",
        cookie: owner.cookie,
        json: { pipeline: customNodeFile("e".repeat(64)) },
      }),
      400,
      "UNKNOWN_CUSTOM_NODE",
    );
    expect(await rowOf(slug)).toEqual(before);

    const tool = { title: "Shrink", pinned: [{ node: "resize", setting: "width" }] };
    const response = await call(app, `/v1/hub/pipelines/${slug}`, {
      method: "PATCH",
      cookie: owner.cookie,
      json: { pipeline: pipelineFile({ version: 1, tool }) },
    });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.pipeline).toEqual(pipelineFile({ tool }));
    expect(body.isTool).toBe(true);
  });

  it("answers 403 to someone else and changes nothing", async () => {
    const owner = await signedInPerson();
    const stranger = await signedInPerson();
    const published = await publish(owner);
    const before = await rowOf(String(published.slug));
    const response = await call(app, `/v1/hub/pipelines/${String(published.slug)}`, {
      method: "PATCH",
      cookie: stranger.cookie,
      json: { title: "Taken over" },
    });
    await expectError(response, 403, "FORBIDDEN");
    expect(await rowOf(String(published.slug))).toEqual(before);
  });

  it("answers 404 to someone else for an archived pipeline, and 401 to anonymous callers", async () => {
    const owner = await signedInPerson();
    const stranger = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie });
    const before = await rowOf(slug);

    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}`, { method: "PATCH", cookie: stranger.cookie, json: { title: "x" } }),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}`, { method: "PATCH", json: { title: "x" } }),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}`, { method: "PATCH", cookie: owner.cookie, json: { title: "x" } }),
      409,
      "PIPELINE_ARCHIVED",
    );
    expect(await rowOf(slug)).toEqual(before);
  });

  it("rejects an empty change", async () => {
    const owner = await signedInPerson();
    const published = await publish(owner);
    const response = await call(app, `/v1/hub/pipelines/${String(published.slug)}`, {
      method: "PATCH",
      cookie: owner.cookie,
      json: {},
    });
    await expectError(response, 400, "VALIDATION_FAILED");
  });
});

describe("POST /v1/hub/pipelines/{slug}/archive", () => {
  it("archives for the owner only", async () => {
    const owner = await signedInPerson();
    const stranger = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);

    await expectError(await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST" }), 401, "UNAUTHORIZED");
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: stranger.cookie }),
      403,
      "FORBIDDEN",
    );
    expect((await rowOf(slug))?.archivedAt).toBeNull();

    const response = await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie });
    expect(response.status).toBe(200);
    expectPipelineShape(await readJson(response));
    expect((await rowOf(slug))?.archivedAt).toBeInstanceOf(Date);
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie }),
      409,
      "PIPELINE_ARCHIVED",
    );
  });
});

describe("PUT and DELETE /v1/hub/pipelines/{slug}/star", () => {
  it("stars and unstars once per person and keeps the count in step", async () => {
    const owner = await signedInPerson();
    const fan = await signedInPerson();
    const published = await publish(owner, { visibility: "unlisted" });
    const path = `/v1/hub/pipelines/${String(published.slug)}/star`;

    const starred = await call(app, path, { method: "PUT", cookie: fan.cookie });
    expect(starred.status).toBe(200);
    const starBody = await readJson(starred);
    expectExactKeys(starBody, ["starred", "starCount"]);
    expect(starBody).toEqual({ starred: true, starCount: 1 });

    await expectError(await call(app, path, { method: "PUT", cookie: fan.cookie }), 409, "ALREADY_STARRED");
    expect((await rowOf(String(published.slug)))?.starCount).toBe(1);

    const detail = await readJson(
      await call(app, `/v1/hub/pipelines/${String(published.slug)}`, { cookie: fan.cookie }),
    );
    expect(detail.starredByMe).toBe(true);

    expect(await readJson(await call(app, path, { method: "DELETE", cookie: fan.cookie }))).toEqual({
      starred: false,
      starCount: 0,
    });
    await expectError(await call(app, path, { method: "DELETE", cookie: fan.cookie }), 409, "NOT_STARRED");
    expect((await rowOf(String(published.slug)))?.starCount).toBe(0);
  });

  it("lowers the count when a user who starred is deleted", async () => {
    const owner = await signedInPerson();
    const fan = await signedInPerson();
    const stays = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    await call(app, `/v1/hub/pipelines/${slug}/star`, { method: "PUT", cookie: fan.cookie });
    await call(app, `/v1/hub/pipelines/${slug}/star`, { method: "PUT", cookie: stays.cookie });
    expect((await rowOf(slug))?.starCount).toBe(2);

    await db.delete(user).where(eq(user.id, fan.id));

    expect((await rowOf(slug))?.starCount).toBe(1);
    expect((await readJson(await call(app, `/v1/hub/pipelines/${slug}`))).starCount).toBe(1);
    const row = await rowOf(slug);
    expect(await db.$count(hubStar, eq(hubStar.pipelineId, row?.id ?? ""))).toBe(1);
  });

  it("refuses anonymous callers and archived pipelines without writing", async () => {
    const owner = await signedInPerson();
    const fan = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    await expectError(await call(app, `/v1/hub/pipelines/${slug}/star`, { method: "PUT" }), 401, "UNAUTHORIZED");
    await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie });
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}/star`, { method: "PUT", cookie: fan.cookie }),
      404,
      "NOT_FOUND",
    );
    const row = await rowOf(slug);
    expect(row?.starCount).toBe(0);
    expect(await db.$count(hubStar, eq(hubStar.pipelineId, row?.id ?? ""))).toBe(0);
  });
});

describe("POST /v1/hub/pipelines/{slug}/fork", () => {
  it("copies a readable pipeline into the caller's own, unlisted by default", async () => {
    const owner = await signedInPerson();
    const forker = await signedInPerson("Grace");
    const published = await publish(owner, { title: "Original" });
    const response = await call(app, `/v1/hub/pipelines/${String(published.slug)}/fork`, {
      method: "POST",
      cookie: forker.cookie,
      json: {},
    });
    expect(response.status).toBe(201);
    const body = await readJson(response);
    expectPipelineShape(body);
    expect(body).toMatchObject({
      title: "Original",
      visibility: "unlisted",
      owner: { id: forker.id, name: "Grace" },
      forkedFrom: published.slug,
      starCount: 0,
    });
    expect(body.slug).not.toBe(published.slug);
    expect(body.pipeline).toEqual(published.pipeline);
  });

  it("keeps the tool and the custom nodes of the file it forks", async () => {
    const owner = await signedInPerson();
    const forker = await signedInPerson();
    const sha256 = await publishedNode(owner);
    const file = {
      ...customNodeFile(sha256),
      tool: { title: "Posterize", pinned: [{ node: "posterize", setting: "levels" }] },
    };
    const published = await publish(owner, { pipeline: file });
    const fork = await readJson(
      await call(app, `/v1/hub/pipelines/${String(published.slug)}/fork`, {
        method: "POST",
        cookie: forker.cookie,
        json: {},
      }),
    );
    expect(fork.pipeline).toEqual(file);
    expect(fork.isTool).toBe(true);
  });

  it("answers 404 for archived pipelines of others and 401 to anonymous callers, writing nothing", async () => {
    const owner = await signedInPerson();
    const forker = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie });
    const before = await db.$count(hubPipeline);
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}/fork`, { method: "POST", json: {} }),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}/fork`, { method: "POST", cookie: forker.cookie, json: {} }),
      404,
      "NOT_FOUND",
    );
    expect(await db.$count(hubPipeline)).toBe(before);
  });

  it("names an unlisted parent only to its owner, so a fork does not give its link away", async () => {
    const owner = await signedInPerson();
    const forker = await signedInPerson();
    const visitor = await signedInPerson();
    const title = `Hidden ${crypto.randomUUID().slice(0, 8)}`;
    const hidden = await publish(owner, { title, visibility: "unlisted" });
    const fork = await readJson(
      await call(app, `/v1/hub/pipelines/${String(hidden.slug)}/fork`, {
        method: "POST",
        cookie: forker.cookie,
        json: { visibility: "public" },
      }),
    );
    expect(fork.forkedFrom).toBeNull();
    const forkPath = `/v1/hub/pipelines/${String(fork.slug)}`;
    for (const viewer of [{}, { cookie: forker.cookie }, { cookie: visitor.cookie }]) {
      expect((await readJson(await call(app, forkPath, viewer))).forkedFrom).toBeNull();
    }
    expect((await readJson(await call(app, forkPath, { cookie: owner.cookie }))).forkedFrom).toBe(hidden.slug);
    const listed = await readJson(await call(app, `/v1/hub/pipelines?q=${encodeURIComponent(title)}`));
    const items = listed.items as Record<string, unknown>[];
    expect(items.map((item) => [item.slug, item.forkedFrom])).toEqual([[fork.slug, null]]);
  });

  it("gives unlisted pipelines a longer link than public ones", async () => {
    const owner = await signedInPerson();
    expect(suffixOf((await publish(owner, { visibility: "unlisted" })).slug)).toHaveLength(12);
    expect(suffixOf((await publish(owner, { visibility: "public" })).slug)).toHaveLength(6);
  });

  it("stops naming the parent once it is archived", async () => {
    const owner = await signedInPerson();
    const forker = await signedInPerson();
    const published = await publish(owner);
    const fork = await readJson(
      await call(app, `/v1/hub/pipelines/${String(published.slug)}/fork`, {
        method: "POST",
        cookie: forker.cookie,
        json: {},
      }),
    );
    await call(app, `/v1/hub/pipelines/${String(published.slug)}/archive`, { method: "POST", cookie: owner.cookie });
    const after = await readJson(await call(app, `/v1/hub/pipelines/${String(fork.slug)}`, { cookie: forker.cookie }));
    expect(after.forkedFrom).toBeNull();
  });
});
