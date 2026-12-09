import { describe, expect, it } from "vite-plus/test";

import { silentLogger } from "../../../lib/logger";
import { loadNativeEngine, nativeEngineFromAddon, nativeRefusalOf } from "../native-engine";

function addon(result: unknown) {
  return {
    nodes: () => ["files", "resize", "output"],
    runPipeline: () => Promise.resolve(result),
  };
}

const OPTIONS = { jobs: 1, memoryBytes: 64 * 1024 * 1024, timeoutMs: 1000, maxPixels: 1000 };

describe("nativeRefusalOf", () => {
  it("reads the code and message of a binding refusal", () => {
    expect(nativeRefusalOf(new Error("image_too_large: File 0: The image dimensions are too large."))).toEqual({
      code: "image_too_large",
      message: "File 0: The image dimensions are too large.",
    });
  });

  it("keeps the host's code at the start of a custom node refusal's message", () => {
    expect(nativeRefusalOf(new Error("invalid_custom_node: hash_mismatch: The custom node a (b) cannot run."))).toEqual(
      {
        code: "invalid_custom_node",
        message: "hash_mismatch: The custom node a (b) cannot run.",
      },
    );
  });

  it("answers null for unknown codes and for anything that is not a refusal", () => {
    expect(nativeRefusalOf(new Error("something_else: no"))).toBeNull();
    expect(nativeRefusalOf(new Error("Missing field `jobs`"))).toBeNull();
    expect(nativeRefusalOf("invalid_file: a string, not an error")).toBeNull();
  });
});

describe("nativeEngineFromAddon", () => {
  it("lists the native node types and passes well-formed results through", async () => {
    const result = {
      status: "complete",
      elapsedMs: 3.5,
      outputs: [{ path: "a.webp", bytes: Buffer.from([1, 2, 3]), format: "webp" }],
      warnings: [],
      failures: [{ nodeId: "resize", source: 0, name: "a.png", code: "damaged", message: "Damaged." }],
    };
    const engine = nativeEngineFromAddon(addon(result));
    expect([...engine.nodeTypes]).toEqual(["files", "resize", "output"]);
    const parsed = await engine.run("{}", [], OPTIONS, []);
    expect(parsed.outputs[0]?.bytes).toEqual(Buffer.from([1, 2, 3]));
    expect(parsed.failures).toEqual(result.failures);
  });

  it("passes the custom node modules to the binding", async () => {
    const received: unknown[] = [];
    const engine = nativeEngineFromAddon({
      nodes: () => ["files", "output", "custom"],
      runPipeline: (...args: unknown[]) => {
        received.push(args[3]);
        return Promise.resolve({ status: "complete", elapsedMs: 1, outputs: [], warnings: [], failures: [] });
      },
    });
    expect(engine.nodeTypes.has("custom")).toBe(true);
    const modules = [{ sha256: "a".repeat(64), bytes: Buffer.from([0, 97, 115, 109]) }];
    await engine.run("{}", [], OPTIONS, modules);
    expect(received).toEqual([modules]);
  });

  it("refuses results that do not match the binding's shape", async () => {
    const engine = nativeEngineFromAddon(
      addon({
        status: "complete",
        elapsedMs: 1,
        outputs: [{ path: "a", bytes: "abc", format: "png" }],
        warnings: [],
        failures: [],
      }),
    );
    await expect(engine.run("{}", [], OPTIONS, [])).rejects.toThrow();
  });
});

describe("loadNativeEngine", () => {
  it("answers null without a path and for a library that does not load", () => {
    expect(loadNativeEngine(undefined, silentLogger)).toBeNull();
    expect(loadNativeEngine("/nonexistent/hexlode-napi.node", silentLogger)).toBeNull();
  });
});
