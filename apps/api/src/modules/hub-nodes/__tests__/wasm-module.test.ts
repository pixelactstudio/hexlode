import { describe, expect, it } from "vite-plus/test";

import { hasWasmHeader, isWithinModuleLimit, sha256Hex } from "../wasm-module";

describe("hasWasmHeader", () => {
  it("accepts the version 1 binary header", () => {
    expect(hasWasmHeader(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]))).toBe(true);
  });

  it("rejects other bytes, other versions and short input", () => {
    expect(hasWasmHeader(new TextEncoder().encode("(module)"))).toBe(false);
    expect(hasWasmHeader(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x02, 0x00, 0x00, 0x00]))).toBe(false);
    expect(hasWasmHeader(new Uint8Array([0x00, 0x61, 0x73, 0x6d]))).toBe(false);
  });
});

describe("isWithinModuleLimit", () => {
  it("allows 1 byte to 4 MB", () => {
    expect(isWithinModuleLimit(0)).toBe(false);
    expect(isWithinModuleLimit(1)).toBe(true);
    expect(isWithinModuleLimit(4 * 1024 * 1024)).toBe(true);
    expect(isWithinModuleLimit(4 * 1024 * 1024 + 1)).toBe(false);
  });
});

describe("sha256Hex", () => {
  it("hashes to lower-case hex", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
