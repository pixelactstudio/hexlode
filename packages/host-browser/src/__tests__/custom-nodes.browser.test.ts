import { describe, expect, it } from "vite-plus/test";
import { checkModule, type CustomNodeService } from "@hexlode/core/custom-nodes";
import { customNodeModule, INVERT_MANIFEST } from "@hexlode/core/testing/wasm-modules";
import { createBrowserCustomNodeService, inspectModuleInWorker } from "#/custom-nodes";

const refused = (code: string) => expect.objectContaining({ name: "CustomNodeError", code });

/** Two pixels: a dark red with some transparency and an opaque orange. */
const image = () => ({
  width: 2,
  height: 1,
  data: new Uint8ClampedArray([10, 20, 30, 40, 200, 100, 0, 255]),
});

async function serviceFor(options: Parameters<typeof customNodeModule>[0], timeoutMs?: number) {
  const { sha256, module } = await checkModule(customNodeModule(options));
  const service: CustomNodeService = createBrowserCustomNodeService({
    modules: new Map([[sha256, module]]),
    timeoutMs,
  });
  return { sha256, service };
}

describe("custom nodes in browser workers", () => {
  it("runs a module in a worker and returns its image, leaving the input unchanged", async () => {
    const { sha256, service } = await serviceFor({});
    const input = image();
    const result = await service.process({
      sha256,
      settings: "{}",
      image: input,
      signal: new AbortController().signal,
    });
    expect({ width: result.width, height: result.height }).toEqual({ width: 2, height: 1 });
    expect([...result.data]).toEqual([245, 235, 225, 40, 55, 155, 255, 255]);
    expect([...input.data]).toEqual([...image().data]);
  });

  it("stops a module that runs past the time limit", async () => {
    const { sha256, service } = await serviceFor({ process: "loop" }, 300);
    const started = performance.now();
    await expect(
      service.process({ sha256, settings: "{}", image: image(), signal: new AbortController().signal }),
    ).rejects.toEqual(refused("timeout"));
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("stops a running module when the run is cancelled", async () => {
    const { sha256, service } = await serviceFor({ process: "loop" }, 30_000);
    const controller = new AbortController();
    const call = service.process({ sha256, settings: "{}", image: image(), signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await expect(call).rejects.toThrow("The run was cancelled.");
  });

  it("reports the module’s own failures with their codes", async () => {
    const trap = await serviceFor({ process: "trap" });
    await expect(
      trap.service.process({
        sha256: trap.sha256,
        settings: "{}",
        image: image(),
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(refused("trap"));
    const failing = await serviceFor({ process: { error: -7 } });
    await expect(
      failing.service.process({
        sha256: failing.sha256,
        settings: "{}",
        image: image(),
        signal: new AbortController().signal,
      }),
    ).rejects.toEqual(refused("guest_error"));
  });

  it("inspects a module in a worker, and stops one whose manifest never returns", async () => {
    const bytes = customNodeModule({ label: "inspect" });
    const inspected = await inspectModuleInWorker(bytes);
    expect(inspected.manifest).toEqual(INVERT_MANIFEST);
    expect(inspected.sha256).toMatch(/^[0-9a-f]{64}$/);

    await expect(inspectModuleInWorker(customNodeModule({ manifestLoops: true }), { timeoutMs: 300 })).rejects.toEqual(
      refused("timeout"),
    );
    await expect(inspectModuleInWorker(customNodeModule({ withImport: true }))).rejects.toEqual(refused("has_imports"));
  });
});
