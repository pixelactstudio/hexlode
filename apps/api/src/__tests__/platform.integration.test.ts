import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import type { Auth } from "@hexlode/auth";
import { initAuth, RESOLVED_CLIENT_IP_HEADER } from "@hexlode/auth";
import type { Database } from "@hexlode/database/client";
import { db, relationalDb } from "@hexlode/database/client";
import { hubPipeline } from "@hexlode/database/schema";
import { expectExactKeys, requireResponseRecord } from "@hexlode/testing/assertions";

import { HEALTH_CHECK_CACHE_MS } from "../constants";
import type { TestApp } from "./harness";
import { API_ORIGIN, call, createTestApp, pipelineFile, readJson, signedInPerson, WEB_ORIGIN } from "./harness";

let app: TestApp;

beforeAll(() => {
  app = createTestApp();
});

/** The middle of a rate limit window, so the requests of one test always share it. */
const MID_WINDOW = () => 1_800_000_030_000;

function octet() {
  return Math.floor(Math.random() * 254) + 1;
}

function randomAddress() {
  return `198.51.${octet()}.${octet()}`;
}

function group() {
  return Math.floor(Math.random() * 0xffff).toString(16);
}

function randomIpv6Network() {
  return `2001:db8:${group()}:${group()}`;
}

const AUTH_TEST_OPTIONS = {
  database: relationalDb,
  baseURL: API_ORIGIN,
  secret: "test-secret-test-secret-test-secret-0123",
  trustedOrigins: [WEB_ORIGIN],
  passkeyRpId: "localhost",
  rateLimitEnabled: false,
};

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const body = await readJson(response);
  expectExactKeys(body, ["error"]);
  const error = requireResponseRecord(body.error);
  expect(error.code).toBe(code);
  expect(JSON.stringify(body)).not.toMatch(/stack|at \/|node_modules/);
  return error;
}

describe("GET /health", () => {
  it("reports the database as up", async () => {
    const response = await call(app, "/health");
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expectExactKeys(body, ["status", "database", "revision"]);
    expect(body).toEqual({ status: "ok", database: "ok", revision: "test" });
  });

  it("asks the database at most once a few seconds, however often it is called", async () => {
    let pings = 0;
    const counting = {
      execute: () => {
        pings += 1;
        return Promise.resolve([]);
      },
    } as unknown as Database;
    let now = 1_800_000_000_000;
    const cached = createTestApp({ database: counting, now: () => now });
    const answers = await Promise.all(Array.from({ length: 5 }, () => call(cached, "/health")));
    expect(answers.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    expect((await call(cached, "/health")).status).toBe(200);
    expect(pings).toBe(1);
    now += HEALTH_CHECK_CACHE_MS;
    expect((await call(cached, "/health")).status).toBe(200);
    expect(pings).toBe(2);
  });

  it("answers 503 when the database does not answer", async () => {
    const unreachable = drizzle(
      new Pool({ connectionString: "postgres://nobody:nothing@127.0.0.1:1/none", connectionTimeoutMillis: 500 }),
      { casing: "snake_case" },
    );
    const broken = createTestApp({ database: unreachable });
    const response = await call(broken, "/health");
    expect(response.status).toBe(503);
    expect(await readJson(response)).toEqual({ status: "unavailable", database: "unavailable", revision: "test" });
    await unreachable.$client.end();
  });
});

describe("GET /openapi.json", () => {
  it("describes every contract route by operation id", async () => {
    const response = await call(app, "/openapi.json");
    expect(response.status).toBe(200);
    const document = await readJson(response);
    expect(document.openapi).toBe("3.1.0");
    const paths = requireResponseRecord(document.paths);
    const operationIds = Object.values(paths).flatMap((item) =>
      Object.values(requireResponseRecord(item)).map((operation) => requireResponseRecord(operation).operationId),
    );
    expect(operationIds.toSorted()).toEqual(
      [
        "apiKeysCreate",
        "apiKeysList",
        "apiKeysRevoke",
        "composePipeline",
        "healthCheck",
        "hubNodesArchive",
        "hubNodesDownload",
        "hubNodesGet",
        "hubNodesList",
        "hubNodesUpload",
        "hubPipelinesArchive",
        "hubPipelinesCreate",
        "hubPipelinesFork",
        "hubPipelinesGet",
        "hubPipelinesList",
        "hubPipelinesStar",
        "hubPipelinesUnstar",
        "hubPipelinesUpdate",
        "runsCreate",
      ].toSorted(),
    );
  });
});

describe("the auth boundary", () => {
  it("serves allowlisted Better Auth endpoints", async () => {
    expect((await call(app, "/api/auth/ok")).status).toBe(200);
    const session = await call(app, "/api/auth/get-session");
    expect(session.status).toBe(200);
    const person = await signedInPerson("Session Person");
    const signedIn = await readJson(await call(app, "/api/auth/get-session", { cookie: person.cookie }));
    expect(requireResponseRecord(signedIn.user).id).toBe(person.id);
  });

  it.each([
    ["POST", "/api/auth/api-key/create"],
    ["GET", "/api/auth/api-key/list"],
    ["POST", "/api/auth/api-key/verify"],
    ["POST", "/api/auth/sign-up/email"],
    ["POST", "/api/auth/sign-in/email"],
    ["GET", "/api/auth/list-sessions"],
    ["POST", "/api/auth/delete-user"],
    ["GET", "/api/auth/test-utils"],
  ])("answers 404 to %s %s", async (method, path) => {
    const person = await signedInPerson();
    const response = await call(app, path, {
      method,
      cookie: person.cookie,
      headers: { origin: WEB_ORIGIN },
      ...(method === "POST" ? { json: { name: "x", email: "a@example.com", password: "password1234" } } : {}),
    });
    await expectError(response, 404, "NOT_FOUND");
  });

  it("issues host-only, HttpOnly, SameSite=Lax session cookies, Secure over https", async () => {
    const options = AUTH_TEST_OPTIONS;
    const plain = await initAuth({ ...options, baseURL: "http://localhost:8787" }).$context;
    const secure = await initAuth({ ...options, baseURL: "https://api.hexlode.test" }).$context;

    expect(plain.authCookies.sessionToken.attributes).toMatchObject({ httpOnly: true, sameSite: "lax", secure: false });
    expect(plain.authCookies.sessionToken.attributes.domain).toBeUndefined();
    expect(secure.authCookies.sessionToken.name.startsWith("__Secure-")).toBe(true);
    expect(secure.authCookies.sessionToken.attributes).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true });
    expect(secure.authCookies.sessionToken.attributes.domain).toBeUndefined();
  });

  it("links a second sign-in method to an account only when the provider verified the email", async () => {
    const context = await initAuth(AUTH_TEST_OPTIONS).$context;
    expect(context.options.account?.accountLinking).toEqual({ enabled: true });
  });
});

/** Better Auth in name only: it records the address header each request reaches it with. */
function recordingAuth(seen: (string | null)[]) {
  return {
    handler: (request: Request) => {
      seen.push(request.headers.get(RESOLVED_CLIENT_IP_HEADER));
      return Promise.resolve(new Response(null, { status: 204 }));
    },
  } as unknown as Auth;
}

describe("the address Better Auth sees", () => {
  it("is the address the API resolved, never one the client wrote", async () => {
    const seen: (string | null)[] = [];
    const direct = createTestApp({ auth: recordingAuth(seen) });
    await call(direct, "/api/auth/ok", {
      clientAddress: "198.51.100.7",
      headers: { [RESOLVED_CLIENT_IP_HEADER]: "6.6.6.6", "x-forwarded-for": "6.6.6.6" },
    });
    const proxied = createTestApp({
      auth: recordingAuth(seen),
      clientIp: { header: "x-forwarded-for", trustedProxies: 1 },
    });
    await call(proxied, "/api/auth/ok", {
      clientAddress: "10.0.0.2",
      headers: { [RESOLVED_CLIENT_IP_HEADER]: "6.6.6.6", "x-forwarded-for": "6.6.6.6, 198.51.100.8" },
    });
    expect(seen).toEqual(["198.51.100.7", "198.51.100.8"]);
  });

  it("is the only header Better Auth reads an address from", async () => {
    const context = await initAuth(AUTH_TEST_OPTIONS).$context;
    const ipAddress = context.options.advanced?.ipAddress;
    expect(ipAddress?.ipAddressHeaders).toEqual([RESOLVED_CLIENT_IP_HEADER]);
    expect(ipAddress).not.toHaveProperty("disableIpTracking", true);
  });
});

describe("cross-origin requests", () => {
  it("allows the web app's origin with credentials and gives others nothing", async () => {
    const allowed = await call(app, "/v1/hub/pipelines", {
      method: "OPTIONS",
      headers: { origin: WEB_ORIGIN, "access-control-request-method": "POST" },
    });
    expect(allowed.headers.get("access-control-allow-origin")).toBe(WEB_ORIGIN);
    expect(allowed.headers.get("access-control-allow-credentials")).toBe("true");

    const refused = await call(app, "/v1/hub/pipelines", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "POST" },
    });
    expect(refused.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("rejects cross-site writes even with a valid session, and writes nothing", async () => {
    const person = await signedInPerson();
    const before = await db.$count(hubPipeline);
    const json = { title: "Cross-site", pipeline: pipelineFile() };
    await expectError(
      await call(app, "/v1/hub/pipelines", {
        method: "POST",
        cookie: person.cookie,
        json,
        headers: { origin: "https://evil.example" },
      }),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await call(app, "/v1/hub/pipelines", {
        method: "POST",
        cookie: person.cookie,
        json,
        headers: { "sec-fetch-site": "cross-site" },
      }),
      403,
      "FORBIDDEN",
    );
    expect(await db.$count(hubPipeline)).toBe(before);

    const sameSite = await call(app, "/v1/hub/pipelines", {
      method: "POST",
      cookie: person.cookie,
      json,
      headers: { origin: WEB_ORIGIN },
    });
    expect(sameSite.status).toBe(201);
  });
});

describe("every response", () => {
  it("carries a request id and strict security headers", async () => {
    const response = await call(app, "/v1/hub/pipelines");
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-powered-by")).toBeNull();
  });

  it("uses the error envelope for unknown routes and malformed bodies", async () => {
    await expectError(await call(app, "/v1/nothing-here"), 404, "NOT_FOUND");
    const person = await signedInPerson();
    await expectError(
      await call(app, "/v1/hub/pipelines", {
        method: "POST",
        cookie: person.cookie,
        body: "{not json",
        headers: { "content-type": "application/json" },
      }),
      400,
      "BAD_REQUEST",
    );
  });
});

describe("limits", () => {
  it("refuses JSON bodies over the limit before parsing them, writing nothing", async () => {
    const person = await signedInPerson();
    const before = await db.$count(hubPipeline);
    const huge = { title: "Huge", pipeline: pipelineFile({ name: "x".repeat(400 * 1024) }) };
    await expectError(
      await call(app, "/v1/hub/pipelines", { method: "POST", cookie: person.cookie, json: huge }),
      413,
      "PAYLOAD_TOO_LARGE",
    );
    expect(await db.$count(hubPipeline)).toBe(before);
  });

  it("limits requests per address and says when to retry", async () => {
    const limited = createTestApp({ rateLimits: { perIp: 2, perCaller: 1000 }, now: MID_WINDOW });
    const clientAddress = randomAddress();
    expect((await call(limited, "/v1/hub/pipelines", { clientAddress })).status).toBe(200);
    expect((await call(limited, "/v1/hub/pipelines", { clientAddress })).status).toBe(200);
    const refused = await call(limited, "/v1/hub/pipelines", { clientAddress });
    await expectError(refused, 429, "RATE_LIMITED");
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect((await call(limited, "/v1/hub/pipelines", { clientAddress: randomAddress() })).status).toBe(200);
    expect((await call(limited, "/health", { clientAddress })).status).toBe(200);
  });

  it("counts a caller behind the proxy by the address the proxy saw, whatever the client wrote", async () => {
    const limited = createTestApp({
      rateLimits: { perIp: 1, perCaller: 1000 },
      now: MID_WINDOW,
      clientIp: { header: "x-forwarded-for", trustedProxies: 1 },
    });
    const caller = randomAddress();
    const through = (written: string) =>
      call(limited, "/v1/hub/pipelines", {
        clientAddress: "10.0.0.2",
        headers: { "x-forwarded-for": `${written}, ${caller}` },
      });
    expect((await through(randomAddress())).status).toBe(200);
    await expectError(await through(randomAddress()), 429, "RATE_LIMITED");
  });

  it("counts IPv6 callers by their /64 network", async () => {
    const limited = createTestApp({ rateLimits: { perIp: 1, perCaller: 1000 }, now: MID_WINDOW });
    const network = randomIpv6Network();
    expect((await call(limited, "/v1/hub/pipelines", { clientAddress: `${network}::1` })).status).toBe(200);
    await expectError(
      await call(limited, "/v1/hub/pipelines", { clientAddress: `${network}:ffff:ffff:ffff:ffff` }),
      429,
      "RATE_LIMITED",
    );
    expect((await call(limited, "/v1/hub/pipelines", { clientAddress: `${randomIpv6Network()}::1` })).status).toBe(200);
  });

  it("limits requests per caller across addresses", async () => {
    const limited = createTestApp({ rateLimits: { perIp: 1000, perCaller: 2 }, now: MID_WINDOW });
    const person = await signedInPerson();
    const other = await signedInPerson();
    for (let index = 0; index < 2; index += 1) {
      expect(
        (await call(limited, "/v1/hub/pipelines", { cookie: person.cookie, clientAddress: randomAddress() })).status,
      ).toBe(200);
    }
    await expectError(
      await call(limited, "/v1/hub/pipelines", { cookie: person.cookie, clientAddress: randomAddress() }),
      429,
      "RATE_LIMITED",
    );
    expect((await call(limited, "/v1/hub/pipelines", { cookie: other.cookie })).status).toBe(200);
  });
});
