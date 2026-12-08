import { beforeAll, describe, expect, it } from "vite-plus/test";

import { API_KEY_MAX_PER_USER } from "@hexlode/api-contract/constants";
import { eq } from "@hexlode/database";
import { db } from "@hexlode/database/client";
import { apikey } from "@hexlode/database/schema";
import { assertNoSensitiveFields, expectExactKeys, requireResponseRecord } from "@hexlode/testing/assertions";

import type { TestApp } from "../../../__tests__/harness";
import { API_KEY_KEYS, apiKeyFor, call, createTestApp, readJson, signedInPerson } from "../../../__tests__/harness";

let app: TestApp;

beforeAll(() => {
  app = createTestApp();
});

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await readJson(response);
  expectExactKeys(body, ["error"]);
  expect(requireResponseRecord(body.error).code).toBe(code);
}

describe("POST /v1/keys", () => {
  it("creates a key, shows it once and stores only its hash", async () => {
    const person = await signedInPerson();
    const response = await call(app, "/v1/keys", {
      method: "POST",
      cookie: person.cookie,
      json: { name: "Build server", expiresInDays: 30 },
    });
    expect(response.status).toBe(201);
    const body = await readJson(response);
    expectExactKeys(body, ["key", "plaintext"]);
    const key = requireResponseRecord(body.key);
    expectExactKeys(key, API_KEY_KEYS);
    assertNoSensitiveFields(key);

    const plaintext = String(body.plaintext);
    expect(plaintext).toMatch(/^hxl_[A-Za-z0-9_-]{64}$/);
    expect(key).toMatchObject({ name: "Build server", start: plaintext.slice(0, 10), lastUsedAt: null });
    const expiresInMs = Date.parse(String(key.expiresAt)) - Date.now();
    expect(expiresInMs).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
    expect(expiresInMs).toBeLessThanOrEqual(30 * 24 * 60 * 60 * 1000);

    const [row] = await db
      .select()
      .from(apikey)
      .where(eq(apikey.id, String(key.id)));
    expect(row?.referenceId).toBe(person.id);
    expect(row?.key).not.toContain(plaintext.slice(4));

    const listed = await readJson(await call(app, "/v1/keys", { cookie: person.cookie }));
    expect(JSON.stringify(listed)).not.toContain(plaintext);
  });

  it("authenticates requests made with the key, as its owner", async () => {
    const person = await signedInPerson("Key Owner");
    const key = await apiKeyFor(app, person);
    const response = await call(app, "/v1/hub/pipelines?scope=mine", { apiKey: key });
    expect(response.status).toBe(200);
    const viaHeader = await call(app, "/v1/hub/pipelines?scope=mine", { headers: { "x-api-key": key } });
    expect(viaHeader.status).toBe(200);
  });

  it("does not let an API key manage API keys", async () => {
    const person = await signedInPerson();
    const key = await apiKeyFor(app, person);
    const before = await db.$count(apikey, eq(apikey.referenceId, person.id));
    await expectError(
      await call(app, "/v1/keys", { method: "POST", apiKey: key, json: { name: "More" } }),
      403,
      "FORBIDDEN",
    );
    await expectError(await call(app, "/v1/keys", { apiKey: key }), 403, "FORBIDDEN");
    expect(await db.$count(apikey, eq(apikey.referenceId, person.id))).toBe(before);
  });

  it("refuses anonymous callers and invalid bodies without writing", async () => {
    const person = await signedInPerson();
    const before = await db.$count(apikey);
    await expectError(await call(app, "/v1/keys", { method: "POST", json: { name: "x" } }), 401, "UNAUTHORIZED");
    for (const json of [
      { name: "" },
      { name: "x".repeat(33) },
      { name: "x", expiresInDays: 0 },
      { name: "x", expiresInDays: 366 },
      { name: "x", prefix: "evil_" },
    ]) {
      await expectError(
        await call(app, "/v1/keys", { method: "POST", cookie: person.cookie, json }),
        400,
        "VALIDATION_FAILED",
      );
    }
    expect(await db.$count(apikey)).toBe(before);
  });

  it(`stops at ${API_KEY_MAX_PER_USER} keys per person`, async () => {
    const person = await signedInPerson();
    for (let index = 0; index < API_KEY_MAX_PER_USER; index += 1) await apiKeyFor(app, person, `Key ${index}`);
    await expectError(
      await call(app, "/v1/keys", { method: "POST", cookie: person.cookie, json: { name: "One too many" } }),
      409,
      "API_KEY_LIMIT",
    );
    expect(await db.$count(apikey, eq(apikey.referenceId, person.id))).toBe(API_KEY_MAX_PER_USER);
  });

  it("holds the limit when requests arrive at the same time", async () => {
    const person = await signedInPerson();
    const room = 2;
    for (let index = 0; index < API_KEY_MAX_PER_USER - room; index += 1) await apiKeyFor(app, person, `Key ${index}`);

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        call(app, "/v1/keys", { method: "POST", cookie: person.cookie, json: { name: `Racing ${index}` } }),
      ),
    );
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(room);
    expect(statuses.filter((status) => status === 409)).toHaveLength(8 - room);
    for (const response of responses.filter((candidate) => candidate.status === 409)) {
      await expectError(response, 409, "API_KEY_LIMIT");
    }
    expect(await db.$count(apikey, eq(apikey.referenceId, person.id))).toBe(API_KEY_MAX_PER_USER);
  });

  it("is held by the database too, whoever inserts the key", async () => {
    const person = await signedInPerson();
    const row = (index: number) => ({
      id: `limit-${person.id}-${index}`,
      referenceId: person.id,
      key: `hash-${index}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    for (let index = 0; index < API_KEY_MAX_PER_USER; index += 1) await db.insert(apikey).values(row(index));
    await expect(db.insert(apikey).values(row(API_KEY_MAX_PER_USER))).rejects.toThrow();
    expect(await db.$count(apikey, eq(apikey.referenceId, person.id))).toBe(API_KEY_MAX_PER_USER);
  });
});

describe("GET /v1/keys", () => {
  it("lists only the caller's keys", async () => {
    const person = await signedInPerson();
    const other = await signedInPerson();
    await apiKeyFor(app, person, "Mine");
    await apiKeyFor(app, other, "Theirs");
    const response = await call(app, "/v1/keys", { cookie: person.cookie });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expectExactKeys(body, ["items"]);
    const items = body.items as Record<string, unknown>[];
    expect(items.map((item) => item.name)).toEqual(["Mine"]);
    for (const item of items) {
      expectExactKeys(item, API_KEY_KEYS);
      assertNoSensitiveFields(item);
    }
    await expectError(await call(app, "/v1/keys"), 401, "UNAUTHORIZED");
  });

  it("records when a key was last used", async () => {
    const person = await signedInPerson();
    const key = await apiKeyFor(app, person);
    await call(app, "/v1/hub/pipelines?scope=mine", { apiKey: key });
    const items = (await readJson(await call(app, "/v1/keys", { cookie: person.cookie }))).items as {
      lastUsedAt: string | null;
    }[];
    expect(items[0]?.lastUsedAt).toEqual(expect.any(String));
  });
});

describe("DELETE /v1/keys/{keyId}", () => {
  it("revokes the caller's key, after which it no longer authenticates", async () => {
    const person = await signedInPerson();
    const key = await apiKeyFor(app, person);
    const [row] = await db.select({ id: apikey.id }).from(apikey).where(eq(apikey.referenceId, person.id));
    const response = await call(app, `/v1/keys/${row?.id}`, { method: "DELETE", cookie: person.cookie });
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expectExactKeys(body, ["id", "revoked"]);
    expect(body).toEqual({ id: row?.id, revoked: true });
    expect(await db.$count(apikey, eq(apikey.referenceId, person.id))).toBe(0);
    await expectError(await call(app, "/v1/hub/pipelines?scope=mine", { apiKey: key }), 401, "UNAUTHORIZED");
  });

  it("answers 404 for someone else's key and leaves it working", async () => {
    const person = await signedInPerson();
    const other = await signedInPerson();
    const otherKey = await apiKeyFor(app, other);
    const [row] = await db.select({ id: apikey.id }).from(apikey).where(eq(apikey.referenceId, other.id));
    await expectError(
      await call(app, `/v1/keys/${row?.id}`, { method: "DELETE", cookie: person.cookie }),
      404,
      "NOT_FOUND",
    );
    await expectError(await call(app, `/v1/keys/${row?.id}`, { method: "DELETE" }), 401, "UNAUTHORIZED");
    expect((await call(app, "/v1/hub/pipelines?scope=mine", { apiKey: otherKey })).status).toBe(200);
  });
});
