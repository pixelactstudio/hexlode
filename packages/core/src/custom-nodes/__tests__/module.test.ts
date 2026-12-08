import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";

import { customNodeModule, INVERT_MANIFEST, moduleOutput } from "#/testing/wasm-modules";

import { MAX_CUSTOM_NODE_MODULE_BYTES, WASM_MAGIC } from "../constants";
import { CustomNodeError } from "../errors";
import { loadCustomNodes } from "../load";
import { checkModule, inspectModule } from "../module";
import { processWithModule, type RgbaImage } from "../process";

const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const refused = (code: string) => expect.objectContaining({ name: "CustomNodeError", code });

/** Two pixels: a dark red with some transparency and an opaque orange. */
const IMAGE: RgbaImage = { width: 2, height: 1, data: new Uint8ClampedArray([10, 20, 30, 40, 200, 100, 0, 255]) };

async function run(options: Parameters<typeof customNodeModule>[0], image = IMAGE) {
  const { module } = await checkModule(customNodeModule(options));
  return processWithModule(module, "{}", image);
}

describe("inspectModule", () => {
  it("returns the SHA-256 of the bytes and the manifest the module reports", async () => {
    const bytes = customNodeModule();
    const inspected = await inspectModule(bytes);
    expect(inspected).toEqual({ sha256: sha256Of(bytes), manifest: INVERT_MANIFEST });
  });

  it("refuses modules over 4 MB before compiling them", async () => {
    const big = new Uint8Array(MAX_CUSTOM_NODE_MODULE_BYTES + 1);
    big.set(WASM_MAGIC);
    await expect(inspectModule(big)).rejects.toEqual(refused("module_too_large"));
  });

  it("refuses bytes that are not a WebAssembly module, or do not compile", async () => {
    await expect(inspectModule(new TextEncoder().encode("(module)"))).rejects.toEqual(refused("invalid_module"));
    await expect(inspectModule(new Uint8Array([...WASM_MAGIC, 0x01, 0xff]))).rejects.toEqual(refused("invalid_module"));
  });

  it("refuses modules that import anything", async () => {
    await expect(inspectModule(customNodeModule({ withImport: true }))).rejects.toEqual(refused("has_imports"));
  });

  it.each(["memory", "hexlode_abi_version", "hexlode_alloc", "hexlode_free", "hexlode_manifest", "hexlode_process"])(
    "refuses a module without %s",
    async (name) => {
      await expect(inspectModule(customNodeModule({ omit: [name] }))).rejects.toEqual(refused("missing_export"));
    },
  );

  it("refuses an export with the wrong signature", async () => {
    await expect(inspectModule(customNodeModule({ wrongManifestSignature: true }))).rejects.toEqual(
      refused("bad_signature"),
    );
  });

  it("refuses modules that start with more than 512 MB of memory", async () => {
    await expect(inspectModule(customNodeModule({ memory: { minimum: 8193, maximum: 8193 } }))).rejects.toEqual(
      refused("out_of_memory"),
    );
  });

  it("refuses modules that declare no memory maximum, before running any of their code", async () => {
    const error = await inspectModule(customNodeModule({ memory: { minimum: 1 }, manifestLoops: true })).catch(
      (reason: unknown) => reason,
    );
    expect(error).toEqual(refused("out_of_memory"));
    expect((error as CustomNodeError).message).toContain("maximum");
  });

  it("refuses modules that declare a memory maximum above 512 MB", async () => {
    await expect(inspectModule(customNodeModule({ memory: { minimum: 1, maximum: 8193 } }))).rejects.toEqual(
      refused("out_of_memory"),
    );
    await expect(
      inspectModule(customNodeModule({ memory: { minimum: 1, maximum: 8192 } })),
    ).resolves.toMatchObject({ manifest: INVERT_MANIFEST });
  });

  it("accepts a declared maximum within the limit", async () => {
    const bytes = customNodeModule({ memory: { minimum: 1, maximum: 64 } });
    await expect(inspectModule(bytes)).resolves.toMatchObject({ sha256: sha256Of(bytes) });
  });

  it("refuses other ABI versions", async () => {
    await expect(inspectModule(customNodeModule({ abiVersion: 2 }))).rejects.toEqual(refused("abi_version"));
  });

  it("refuses manifests that are not JSON, lie outside memory or break the schema", async () => {
    await expect(inspectModule(customNodeModule({ manifest: "{not json" }))).rejects.toEqual(refused("bad_manifest"));
    await expect(inspectModule(customNodeModule({ manifestAt: { pointer: 65_530, length: 100 } }))).rejects.toEqual(
      refused("bad_manifest"),
    );
    await expect(
      inspectModule(
        customNodeModule({
          manifest: { ...INVERT_MANIFEST, settings: { type: "object", properties: { x: { type: "array" } } } },
        }),
      ),
    ).rejects.toEqual(refused("bad_manifest"));
    await expect(
      inspectModule(customNodeModule({ manifest: { ...INVERT_MANIFEST, version: "latest" } })),
    ).rejects.toEqual(refused("bad_manifest"));
  });

  it("names the failing part of a manifest in the message", async () => {
    const error = await inspectModule(customNodeModule({ manifest: { ...INVERT_MANIFEST, version: "latest" } })).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(CustomNodeError);
    expect((error as CustomNodeError).message).toContain("version");
  });
});

describe("processWithModule", () => {
  it("runs the module on the pixels and returns its image", async () => {
    const result = await run({});
    expect(result.width).toBe(2);
    expect(result.height).toBe(1);
    expect([...result.data]).toEqual([245, 235, 225, 40, 55, 155, 255, 255]);
  });

  it("leaves the input pixels unchanged", async () => {
    const data = new Uint8ClampedArray(IMAGE.data);
    await run({}, { ...IMAGE, data });
    expect([...data]).toEqual([...IMAGE.data]);
  });

  it("returns a different size when the module does", async () => {
    const pixels = new Uint8Array(3 * 2 * 4).fill(7);
    const result = await run({ process: { output: moduleOutput(3, 2, pixels) } });
    expect({ width: result.width, height: result.height }).toEqual({ width: 3, height: 2 });
    expect([...result.data]).toEqual([...pixels]);
  });

  it("reports a negative result as the module's own error", async () => {
    await expect(run({ process: { error: -3 } })).rejects.toEqual(refused("guest_error"));
  });

  it("reports a trap", async () => {
    await expect(run({ process: "trap" })).rejects.toEqual(refused("trap"));
  });

  it("refuses output whose length does not match its header", async () => {
    const output = moduleOutput(2, 2, new Uint8Array(4));
    await expect(run({ process: { output } })).rejects.toEqual(refused("bad_output"));
  });

  it("refuses output outside the pixel limits", async () => {
    await expect(run({ process: { output: moduleOutput(0, 1, new Uint8Array(0)) } })).rejects.toEqual(
      refused("bad_output"),
    );
    await expect(run({ process: { output: moduleOutput(20_000, 1, new Uint8Array(0)) } })).rejects.toEqual(
      refused("bad_output"),
    );
  });

  it("refuses an image whose pixels do not match its size", async () => {
    await expect(run({}, { width: 3, height: 1, data: IMAGE.data })).rejects.toThrow(RangeError);
  });
});

describe("loadCustomNodes", () => {
  it("loads each listed module and refuses bytes that do not match the listed hash", async () => {
    const bytes = customNodeModule({ label: "load" });
    const sha256 = sha256Of(bytes);
    const source = { load: async () => bytes };
    const loaded = await loadCustomNodes({ customNodes: [{ id: "invert", sha256 }] }, { source });
    expect(loaded).toEqual([{ sha256, manifest: INVERT_MANIFEST, bytes }]);

    await expect(
      loadCustomNodes({ customNodes: [{ id: "invert", sha256: "0".repeat(64) }] }, { source }),
    ).rejects.toEqual(refused("hash_mismatch"));
  });

  it("loads nothing for a pipeline without custom nodes", async () => {
    const source = { load: () => Promise.reject(new Error("not called")) };
    expect(await loadCustomNodes(undefined, { source })).toEqual([]);
  });
});
