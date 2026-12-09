import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { eq } from "@hexlode/database";
import { db } from "@hexlode/database/client";
import { hubNode } from "@hexlode/database/schema";
import { assertNoSensitiveFields, expectExactKeys, requireResponseRecord } from "@hexlode/testing/assertions";

import type { TestApp, TestPerson } from "../../../__tests__/harness";
import {
  apiKeyFor,
  AUTHOR_KEYS,
  call,
  createTestApp,
  NODE_KEYS,
  readJson,
  signedInPerson,
} from "../../../__tests__/harness";

let app: TestApp;

beforeAll(() => {
  app = createTestApp();
});

/** A custom node in the Hub, written straight to the table so these tests do not depend on uploads. */
async function publishedNode(owner: TestPerson, name = `Node ${crypto.randomUUID().slice(0, 8)}`) {
  const module = new TextEncoder().encode(`module ${crypto.randomUUID()}`);
  const sha256 = createHash("sha256").update(module).digest("hex");
  await db.insert(hubNode).values({
    sha256,
    ownerId: owner.id,
    name,
    version: "1.0.0",
    manifest: { name, version: "1.0.0", description: "", settings: { type: "object", properties: {} } },
    sizeBytes: module.byteLength,
    module,
  });
  return { sha256, module, name };
}

async function archivedAtOf(sha256: string) {
  const [row] = await db.select({ archivedAt: hubNode.archivedAt }).from(hubNode).where(eq(hubNode.sha256, sha256));
  return row?.archivedAt;
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await readJson(response);
  expectExactKeys(body, ["error"]);
  expect(requireResponseRecord(body.error).code).toBe(code);
}

describe("POST /v1/hub/nodes/{sha256}/archive", () => {
  it("archives the owner's node and returns it with the time it was archived", async () => {
    const owner = await signedInPerson("Lin");
    const node = await publishedNode(owner);

    const response = await call(app, `/v1/hub/nodes/${node.sha256}/archive`, { method: "POST", cookie: owner.cookie });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expectExactKeys(body, NODE_KEYS);
    expectExactKeys(requireResponseRecord(body.owner), AUTHOR_KEYS);
    assertNoSensitiveFields(body);
    expect(body).toMatchObject({ sha256: node.sha256, owner: { id: owner.id, name: "Lin" } });
    expect(body.archivedAt).toEqual(expect.any(String));
    expect(await archivedAtOf(node.sha256)).toBeInstanceOf(Date);
  });

  it("accepts an API key", async () => {
    const owner = await signedInPerson();
    const node = await publishedNode(owner);
    const key = await apiKeyFor(app, owner);
    const response = await call(app, `/v1/hub/nodes/${node.sha256}/archive`, { method: "POST", apiKey: key });
    expect(response.status).toBe(200);
  });

  it("answers 403 to someone else, 401 to anonymous callers and 404 to unknown hashes, changing nothing", async () => {
    const owner = await signedInPerson();
    const stranger = await signedInPerson();
    const node = await publishedNode(owner);
    const path = `/v1/hub/nodes/${node.sha256}/archive`;

    await expectError(await call(app, path, { method: "POST", cookie: stranger.cookie }), 403, "FORBIDDEN");
    await expectError(await call(app, path, { method: "POST" }), 401, "UNAUTHORIZED");
    await expectError(
      await call(app, `/v1/hub/nodes/${"9".repeat(64)}/archive`, { method: "POST", cookie: owner.cookie }),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await call(app, "/v1/hub/nodes/not-a-hash/archive", { method: "POST", cookie: owner.cookie }),
      400,
      "VALIDATION_FAILED",
    );
    expect(await archivedAtOf(node.sha256)).toBeNull();
  });

  it("answers 409 when the node is already archived", async () => {
    const owner = await signedInPerson();
    const node = await publishedNode(owner);
    const path = `/v1/hub/nodes/${node.sha256}/archive`;
    expect((await call(app, path, { method: "POST", cookie: owner.cookie })).status).toBe(200);
    const first = await archivedAtOf(node.sha256);
    await expectError(await call(app, path, { method: "POST", cookie: owner.cookie }), 409, "NODE_ARCHIVED");
    expect(await archivedAtOf(node.sha256)).toEqual(first);
  });

  it("hides the node from the list but keeps its metadata and module readable by hash", async () => {
    const owner = await signedInPerson();
    const node = await publishedNode(owner);
    const listed = async () => {
      const body = await readJson(await call(app, `/v1/hub/nodes?q=${encodeURIComponent(node.name)}`));
      return (body.items as { sha256: string }[]).map((item) => item.sha256);
    };
    expect(await listed()).toEqual([node.sha256]);

    await call(app, `/v1/hub/nodes/${node.sha256}/archive`, { method: "POST", cookie: owner.cookie });

    expect(await listed()).toEqual([]);
    const detail = await call(app, `/v1/hub/nodes/${node.sha256}`);
    expect(detail.status).toBe(200);
    const body = await readJson(detail);
    expectExactKeys(body, NODE_KEYS);
    expect(body.archivedAt).toEqual(expect.any(String));
    const download = await call(app, `/v1/hub/nodes/${node.sha256}/module`);
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(node.module);
  });

  it("lists nodes that are not archived with archivedAt null", async () => {
    const owner = await signedInPerson();
    const node = await publishedNode(owner);
    const body = await readJson(await call(app, `/v1/hub/nodes?q=${encodeURIComponent(node.name)}`));
    const [item] = body.items as Record<string, unknown>[];
    expect(item?.archivedAt).toBeNull();
  });
});

describe("GET /v1/hub/nodes?scope=mine", () => {
  it("lists only the caller's own nodes, archived ones included, newest first", async () => {
    const owner = await signedInPerson();
    const other = await signedInPerson();
    const first = await publishedNode(owner);
    const second = await publishedNode(owner);
    await publishedNode(other);
    await call(app, `/v1/hub/nodes/${first.sha256}/archive`, { method: "POST", cookie: owner.cookie });

    const response = await call(app, "/v1/hub/nodes?scope=mine&limit=50", { cookie: owner.cookie });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    const items = body.items as { sha256: string; owner: { id: string }; archivedAt: string | null }[];
    expect(items.map((item) => item.sha256)).toEqual([second.sha256, first.sha256]);
    expect(items.every((item) => item.owner.id === owner.id)).toBe(true);
    expect(items[1]?.archivedAt).toEqual(expect.any(String));
  });

  it("accepts an API key", async () => {
    const owner = await signedInPerson();
    const node = await publishedNode(owner);
    const key = await apiKeyFor(app, owner);
    const body = await readJson(await call(app, "/v1/hub/nodes?scope=mine", { apiKey: key }));
    expect((body.items as { sha256: string }[]).map((item) => item.sha256)).toEqual([node.sha256]);
  });

  it("answers 401 to anonymous callers", async () => {
    await expectError(await call(app, "/v1/hub/nodes?scope=mine"), 401, "UNAUTHORIZED");
  });

  it("keeps listing everyone's nodes that are not archived by default", async () => {
    const owner = await signedInPerson();
    const other = await signedInPerson();
    const name = `Shared ${crypto.randomUUID().slice(0, 8)}`;
    const mine = await publishedNode(owner, `${name} a`);
    const theirs = await publishedNode(other, `${name} b`);
    const body = await readJson(
      await call(app, `/v1/hub/nodes?q=${encodeURIComponent(name)}`, { cookie: owner.cookie }),
    );
    expect((body.items as { sha256: string }[]).map((item) => item.sha256).toSorted()).toEqual(
      [mine.sha256, theirs.sha256].toSorted(),
    );
  });
});
