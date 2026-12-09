import { describe, expect, it } from "vite-plus/test";

import { rateLimitKeyOf, readApiKeyCredential } from "../principal";

describe("readApiKeyCredential", () => {
  it("reads a bearer token", () => {
    expect(readApiKeyCredential(new Headers({ authorization: "Bearer hxl_abc" }), "x-api-key")).toBe("hxl_abc");
    expect(readApiKeyCredential(new Headers({ authorization: "bearer   hxl_abc " }), "x-api-key")).toBe("hxl_abc");
  });

  it("reads the key header when there is no bearer token", () => {
    expect(readApiKeyCredential(new Headers({ "x-api-key": "hxl_abc" }), "x-api-key")).toBe("hxl_abc");
  });

  it("ignores other schemes and malformed values", () => {
    expect(readApiKeyCredential(new Headers({ authorization: "Basic dXNlcjpwYXNz" }), "x-api-key")).toBeNull();
    expect(readApiKeyCredential(new Headers({ authorization: "Bearer a b" }), "x-api-key")).toBeNull();
    expect(readApiKeyCredential(new Headers(), "x-api-key")).toBeNull();
  });
});

describe("rateLimitKeyOf", () => {
  it("gives each API key its own budget and sessions one per user", () => {
    expect(rateLimitKeyOf({ kind: "session", userId: "u1", name: "A" })).toBe("user:u1");
    expect(rateLimitKeyOf({ kind: "api-key", userId: "u1", name: "A", keyId: "k1" })).toBe("key:k1");
  });
});
