import { describe, expect, it } from "vite-plus/test";

import { base64ToBytes, base64UrlToBytes, bytesToBase64, bytesToBase64Url } from "../base64.ts";

const every = Uint8Array.from({ length: 256 }, (_, index) => index);

describe("base64", () => {
  it("round-trips every byte value", () => {
    expect(base64ToBytes(bytesToBase64(every))).toEqual(every);
    expect(base64UrlToBytes(bytesToBase64Url(every))).toEqual(every);
  });

  it("round-trips more bytes than one chunk", () => {
    const large = Uint8Array.from({ length: 100_000 }, (_, index) => (index * 31) % 256);
    expect(base64ToBytes(bytesToBase64(large))).toEqual(large);
  });

  it("writes links without +, / or padding", () => {
    expect(bytesToBase64(new Uint8Array([251, 255]))).toBe("+/8=");
    expect(bytesToBase64Url(new Uint8Array([251, 255]))).toBe("-_8");
  });
});
