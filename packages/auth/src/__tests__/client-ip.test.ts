import { describe, expect, it } from "vite-plus/test";

import { readClientIp } from "../client-ip";

const forwarded = (value: string) => new Headers({ "x-forwarded-for": value });

describe("readClientIp", () => {
  it("takes the entry the nearest trusted proxy appended, not the one the client wrote", () => {
    expect(readClientIp(forwarded("6.6.6.6, 198.51.100.7"), "x-forwarded-for", 1)).toBe("198.51.100.7");
    expect(readClientIp(forwarded("198.51.100.7"), "x-forwarded-for", 1)).toBe("198.51.100.7");
  });

  it("skips the addresses of further trusted proxies", () => {
    expect(readClientIp(forwarded("6.6.6.6, 198.51.100.7, 203.0.113.1"), "x-forwarded-for", 2)).toBe("198.51.100.7");
  });

  it("finds nothing when the chain is shorter than the trusted proxies, or the entry is not an address", () => {
    expect(readClientIp(forwarded("198.51.100.7"), "x-forwarded-for", 2)).toBeNull();
    expect(readClientIp(forwarded("198.51.100.7, not-an-ip"), "x-forwarded-for", 1)).toBeNull();
    expect(readClientIp(new Headers(), "x-forwarded-for", 1)).toBeNull();
  });

  it("reads single-address headers as they are", () => {
    expect(readClientIp(new Headers({ "cf-connecting-ip": "2001:db8::1" }), "cf-connecting-ip", 1)).toBe("2001:db8::1");
    expect(readClientIp(new Headers({ "x-real-ip": " 198.51.100.7 " }), "x-real-ip", 1)).toBe("198.51.100.7");
    expect(readClientIp(new Headers({ "x-real-ip": "1.2.3.4, 5.6.7.8" }), "x-real-ip", 1)).toBeNull();
  });
});
