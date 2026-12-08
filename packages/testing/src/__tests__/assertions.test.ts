import { describe, expect, it } from "vite-plus/test";

import { assertNoSensitiveFields, expectExactKeys, isSensitiveKey, requireResponseRecord } from "../assertions";

describe("isSensitiveKey", () => {
  it.each(["password", "client_secret", "session-token", "apiKey", "ipAddress", "email", "referenceId"])(
    "flags %s",
    (key) => expect(isSensitiveKey(key)).toBe(true),
  );

  it.each(["id", "name", "start", "plaintext", "sha256", "starCount", "owner"])("allows %s", (key) =>
    expect(isSensitiveKey(key)).toBe(false),
  );
});

describe("assertNoSensitiveFields", () => {
  it("finds a sensitive key nested in arrays and objects", () => {
    expect(() => assertNoSensitiveFields({ items: [{ owner: { id: "u", email: "a@example.com" } }] })).toThrow(
      '"email" at $.items[0].owner.email',
    );
  });

  it("passes a clean payload", () => {
    expect(() =>
      assertNoSensitiveFields({ items: [{ owner: { id: "u", name: "A" } }], nextCursor: null }),
    ).not.toThrow();
  });
});

describe("expectExactKeys", () => {
  it("passes when the keys match in any order", () => {
    expect(() => expectExactKeys({ b: 1, a: 2 }, ["a", "b"])).not.toThrow();
  });

  it("fails on a missing or an extra key", () => {
    expect(() => expectExactKeys({ a: 1 }, ["a", "b"])).toThrow("unexpected keys");
    expect(() => expectExactKeys({ a: 1, b: 2, c: 3 }, ["a", "b"])).toThrow("unexpected keys");
  });
});

describe("requireResponseRecord", () => {
  it("accepts objects and rejects arrays, null and scalars", () => {
    expect(requireResponseRecord({ a: 1 })).toEqual({ a: 1 });
    for (const value of [[], null, "x", 1]) expect(() => requireResponseRecord(value)).toThrow();
  });
});
