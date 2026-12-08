import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";

import type { CustomNodeSource } from "@hexlode/core/custom-nodes";
import { customNodeModule } from "@hexlode/core/testing/wasm-modules";
import type { Pipeline } from "@hexlode/format";
import { CustomNodeLoadError, createCustomNodeLoader } from "#/features/custom-nodes/loader";

const MODULE = customNodeModule({ label: "loader" });
const SHA = createHash("sha256").update(MODULE).digest("hex");
const REQUIREMENT = { id: "invert@1.0.0", sha256: SHA };
const REQUIRES = { customNodes: [REQUIREMENT] };

function pipelineWith(types: string[]): Pipeline {
  return {
    nodes: [
      { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
      ...types.map((type, index) => ({ id: `n${index}`, type, settings: {}, position: { x: 0, y: 0 } })),
    ],
    connections: [],
  };
}

/** A source that serves these bytes and counts how often it was asked. */
function counting(serve: () => Promise<Uint8Array>) {
  let calls = 0;
  const source: CustomNodeSource = {
    load: async () => {
      calls += 1;
      return serve();
    },
  };
  return { source, calls: () => calls };
}

describe("createCustomNodeLoader", () => {
  it("refuses a pipeline with a custom node when there is no source, naming the node", async () => {
    const loader = createCustomNodeLoader({ source: null });
    expect(loader.available).toBe(false);
    const loading = loader.forPipeline(pipelineWith([`custom:${SHA}`]), REQUIRES);
    await expect(loading).rejects.toBeInstanceOf(CustomNodeLoadError);
    await expect(loading).rejects.toMatchObject({
      node: "invert@1.0.0",
      message: expect.stringContaining("invert@1.0.0"),
    });
  });

  it("needs nothing for a pipeline without custom nodes, even with no source", async () => {
    const loader = createCustomNodeLoader({ source: null });
    expect(await loader.forPipeline(pipelineWith(["convert"]), undefined)).toEqual([]);
  });

  it("refuses a custom node the pipeline does not list", async () => {
    const { source, calls } = counting(async () => MODULE);
    const loader = createCustomNodeLoader({ source });
    await expect(loader.forPipeline(pipelineWith([`custom:${SHA}`]), undefined)).rejects.toMatchObject({
      name: "CustomNodeLoadError",
      node: SHA,
    });
    expect(calls()).toBe(0);
  });

  it("loads a listed module once and keeps it for the next run", async () => {
    const { source, calls } = counting(async () => MODULE);
    const loader = createCustomNodeLoader({ source });
    const pipeline = pipelineWith([`custom:${SHA}`, `custom:${SHA}`]);

    const [loaded] = await loader.forPipeline(pipeline, REQUIRES);
    expect(loaded?.sha256).toBe(SHA);
    expect(loaded?.manifest.name).toBe("Invert");
    expect([...(loaded?.bytes ?? [])]).toEqual([...MODULE]);

    await loader.forPipeline(pipeline, REQUIRES);
    expect(calls()).toBe(1);
  });

  it("refuses bytes that do not hash to the listed SHA-256", async () => {
    const other = customNodeModule({ label: "someone else" });
    const loader = createCustomNodeLoader({ source: counting(async () => other).source });
    await expect(loader.load(REQUIREMENT)).rejects.toMatchObject({
      name: "CustomNodeLoadError",
      node: "invert@1.0.0",
      message: expect.stringContaining("could not be loaded"),
    });
  });

  it("tries a failed module again on the next run", async () => {
    let attempt = 0;
    const { source, calls } = counting(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("The Hub is unavailable.");
      return MODULE;
    });
    const loader = createCustomNodeLoader({ source });
    const pipeline = pipelineWith([`custom:${SHA}`]);

    await expect(loader.forPipeline(pipeline, REQUIRES)).rejects.toThrow("The Hub is unavailable.");
    await expect(loader.forPipeline(pipeline, REQUIRES)).resolves.toHaveLength(1);
    expect(calls()).toBe(2);
  });
});
