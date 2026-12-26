import { describe, expect, it } from "vite-plus/test";

import { faultOf } from "../../engine/fault.ts";
import { CodecLoadError, isLoadFailure } from "../codec-load.ts";

const trap = (name: string, message: string) => Object.assign(new Error(message), { name });

describe("codecs that fail to load", () => {
  it("knows a download or start-up failure from a file that cannot be decoded", () => {
    for (const failure of [
      new TypeError("Failed to fetch dynamically imported module: https://example.com/webp_enc.js"),
      new TypeError("error loading dynamically imported module: https://example.com/webp_enc.js"),
      new TypeError("Importing a module script failed."),
      new TypeError("Load failed"),
      new TypeError("NetworkError when attempting to fetch resource."),
      trap("RuntimeError", "Aborted(both async and sync fetching of the wasm failed)"),
      trap("CompileError", "WebAssembly.instantiate(): expected magic word 00 61 73 6d, found 3c 21 64 6f"),
    ]) {
      expect(isLoadFailure(failure), failure.message).toBe(true);
    }
    for (const failure of [
      new Error("Decoding error"),
      trap("RuntimeError", "unreachable"),
      trap("RuntimeError", "memory access out of bounds"),
      new TypeError("Cannot read properties of undefined"),
      "Failed",
    ]) {
      expect(isLoadFailure(failure), String(failure)).toBe(false);
    }
  });

  it("says what to do, and is reported with what went wrong", () => {
    const error = new CodecLoadError(new TypeError("Failed to fetch"));
    expect(error.message).toBe("The image converter could not be loaded. Check your connection and try again.");
    expect(faultOf(error)).toMatchObject({ name: "CodecLoadError", message: error.message });
    expect(faultOf(error)?.stack).toContain("Caused by: TypeError: Failed to fetch");
  });
});
