import { beforeAll, describe, expect, it } from "vite-plus/test";

import { eq } from "@hexlode/database";
import { db } from "@hexlode/database/client";
import { hubPipeline, hubStar } from "@hexlode/database/schema";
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

async function rowOf(slug: string) {
  const [row] = await db.select().from(hubPipeline).where(eq(hubPipeline.slug, slug));
  return row;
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
}

describe("POST /v1/hub/pipelines", () => {
  it("publishes a pipeline for a signed-in caller", async () => {
    const owner = await signedInPerson("Ada");
    const body = await publish(owner, { title: "Sharpen & Shrink", pipeline: pipelineFile({ tool: { title: "Shrink", pinned: [{ node: "resize", setting: "width" }] } }) });

    expectPipelineShape(body);
    expect(body).toMatchObject({
      title: "Sharpen & Shrink",
      visibility: "public",
      isTool: true,
      starCount: 0,
      owner: { id: owner.id, name: "Ada" },
      forkedFrom: null,
      starredByMe: false,
      archivedAt: null,
    });
    expect(body.slug).toMatch(/^sharpen-shrink-[a-z0-9]{6}$/);
    const row = await rowOf(String(body.slug));
    expect(row?.ownerId).toBe(owner.id);
    expect(row?.tool).toEqual({ title: "Shrink", pinned: [{ node: "resize", setting: "width" }] });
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
    const badFiles = [
      pipelineFile({ format: "something-else" }),
      pipelineFile({ connections: [{ id: "c1", source: "ghost", sourcePort: "image", target: "resize" }] }),
      pipelineFile({ nodes: [{ id: "a", type: "Not A Type", settings: {}, position: { x: 0, y: 0 } }], connections: [] }),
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
    }
  });

  it("hides archived pipelines from everyone but their owner", async () => {
    const owner = await signedInPerson();
    const stranger = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    expect((await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie })).status).toBe(200);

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
    expect(seen).toEqual([...slugs].reverse());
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
    await expectError(await call(app, `/v1/hub/pipelines/${slug}`, { method: "PATCH", json: { title: "x" } }), 401, "UNAUTHORIZED");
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

    const detail = await readJson(await call(app, `/v1/hub/pipelines/${String(published.slug)}`, { cookie: fan.cookie }));
    expect(detail.starredByMe).toBe(true);

    expect(await readJson(await call(app, path, { method: "DELETE", cookie: fan.cookie }))).toEqual({
      starred: false,
      starCount: 0,
    });
    await expectError(await call(app, path, { method: "DELETE", cookie: fan.cookie }), 409, "NOT_STARRED");
    expect((await rowOf(String(published.slug)))?.starCount).toBe(0);
  });

  it("refuses anonymous callers and archived pipelines without writing", async () => {
    const owner = await signedInPerson();
    const fan = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    await expectError(await call(app, `/v1/hub/pipelines/${slug}/star`, { method: "PUT" }), 401, "UNAUTHORIZED");
    await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie });
    await expectError(await call(app, `/v1/hub/pipelines/${slug}/star`, { method: "PUT", cookie: fan.cookie }), 404, "NOT_FOUND");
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

  it("answers 404 for archived pipelines of others and 401 to anonymous callers, writing nothing", async () => {
    const owner = await signedInPerson();
    const forker = await signedInPerson();
    const published = await publish(owner);
    const slug = String(published.slug);
    await call(app, `/v1/hub/pipelines/${slug}/archive`, { method: "POST", cookie: owner.cookie });
    const before = await db.$count(hubPipeline);
    await expectError(await call(app, `/v1/hub/pipelines/${slug}/fork`, { method: "POST", json: {} }), 401, "UNAUTHORIZED");
    await expectError(
      await call(app, `/v1/hub/pipelines/${slug}/fork`, { method: "POST", cookie: forker.cookie, json: {} }),
      404,
      "NOT_FOUND",
    );
    expect(await db.$count(hubPipeline)).toBe(before);
  });

  it("stops naming the parent once it is archived", async () => {
    const owner = await signedInPerson();
    const forker = await signedInPerson();
    const published = await publish(owner);
    const fork = await readJson(
      await call(app, `/v1/hub/pipelines/${String(published.slug)}/fork`, { method: "POST", cookie: forker.cookie, json: {} }),
    );
    await call(app, `/v1/hub/pipelines/${String(published.slug)}/archive`, { method: "POST", cookie: owner.cookie });
    const after = await readJson(await call(app, `/v1/hub/pipelines/${String(fork.slug)}`, { cookie: forker.cookie }));
    expect(after.forkedFrom).toBeNull();
  });
});
