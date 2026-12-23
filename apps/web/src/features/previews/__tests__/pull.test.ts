import { describe, expect, it } from "vite-plus/test";

import { createFlowPlan, type Item, type NodeRegistry } from "@hexlode/core/engine";
import { productRegistry } from "@hexlode/core/nodes";
import type { Pipeline } from "@hexlode/format";
import { pullPreviews } from "#/features/previews/pull";

const PHOTO: Item = {
  meta: { kind: "image", format: "jpeg", name: "photo.jpg", source: { size: 1, format: "jpeg" } },
  payload: {},
};

const convertTo = (item: Item, format: "jpeg" | "png"): Item => ({ meta: { ...item.meta, format }, payload: {} });

/** The product's nodes with stand-in work: each makes one image and counts how often it ran. */
function counting(fails: (nodeId: string, run: number) => boolean = () => false) {
  const runs: string[] = [];
  /** How many items each combining node was given. */
  const combined: Record<string, number> = {};
  const registry: NodeRegistry = {
    list: productRegistry.list,
    get(type) {
      const definition = productRegistry.get(type);
      if (!definition) return undefined;
      return {
        ...definition,
        async run(input, settings, { nodeId }) {
          runs.push(nodeId);
          if (fails(nodeId, runs.filter((id) => id === nodeId).length)) throw new Error("Not this one.");
          if (input.mode === "all") {
            combined[nodeId] = input.count;
            return [{ port: "out", item: { ...PHOTO, payload: {} } }];
          }
          return [
            { port: "out", item: convertTo(input.item, type === "convert" ? (settings.format as "png") : "jpeg") },
          ];
        },
      };
    },
  };
  return { registry, runs, combined };
}

function pipelineOf(types: Record<string, string | [string, Record<string, unknown>]>, ...links: string[]): Pipeline {
  return {
    nodes: Object.entries(types).map(([id, spec]) => {
      const [type, settings] = typeof spec === "string" ? [spec, {}] : spec;
      return { id, type, settings, position: { x: 0, y: 0 } };
    }),
    connections: links.map((link, index) => {
      const [source, target] = link.split(">");
      return { id: `c${index}`, source, sourcePort: "out", target };
    }),
  };
}

async function pull(pipeline: Pipeline, registry: NodeRegistry, focus?: string) {
  const ready: string[] = [];
  const made: string[] = [];
  await pullPreviews({
    pipeline,
    plan: createFlowPlan(pipeline, registry),
    sample: { key: "sample", item: PHOTO },
    focus,
    pause: async () => undefined,
    deps: { services: {}, signal: new AbortController().signal, emit: () => undefined },
    observe: (nodeId) => made.push(nodeId),
    ready: async (nodeId) => {
      ready.push(nodeId);
    },
  });
  return { ready, made };
}

describe("pulling previews", () => {
  it("runs each node of a branchy pipeline once", async () => {
    const { registry, runs } = counting();
    const branchy = pipelineOf(
      {
        files: "files",
        pad: "pad",
        blur: "sharpen-blur",
        background: "background",
        text: "text-watermark",
        logo: "image-watermark",
        output: "output",
      },
      "files>pad",
      "files>background",
      "pad>blur",
      "pad>logo",
      "blur>text",
      "background>text",
      "logo>text",
      "logo>background",
      "text>output",
      "background>output",
      "logo>output",
      "blur>output",
      "pad>output",
      "pad>text",
    );
    const { ready } = await pull(branchy, registry);
    expect(runs.toSorted()).toEqual(["background", "blur", "logo", "output", "pad", "text"]);
    expect(ready.toSorted()).toEqual(["background", "blur", "files", "logo", "output", "pad", "text"]);
  });

  it("runs only what the focus needs before it", async () => {
    const { registry } = counting();
    const pipeline = pipelineOf(
      { files: "files", side: "resize", first: "resize", wanted: "resize", out: "output" },
      "files>side",
      "files>first",
      "first>wanted",
      "side>out",
      "wanted>out",
    );
    const { ready } = await pull(pipeline, registry, "wanted");
    expect(ready).toEqual(["files", "first", "wanted", "side", "out"]);
  });

  it("gives a combining node every item, also ones its previews did not need", async () => {
    const { registry, combined } = counting();
    const pipeline = pipelineOf(
      { files: "files", a: "resize", b: "resize", both: "rotate", pdf: "images-to-pdf" },
      "files>a",
      "files>b",
      "a>both",
      "b>both",
      "both>pdf",
      "a>pdf",
    );
    await pull(pipeline, registry);
    expect(combined.pdf).toBe(3);
  });

  it("goes on to a later item when a node skips or fails the first", async () => {
    const pipeline = pipelineOf(
      {
        files: "files",
        jpeg: "resize",
        png: ["convert", { format: "png" }],
        both: ["convert", { format: "png" }],
        only: "optimize-png",
      },
      "files>jpeg",
      "files>png",
      "jpeg>only",
      "png>only",
      "jpeg>both",
      "png>both",
    );
    const { registry, runs } = counting((nodeId, run) => nodeId === "both" && run === 1);
    const { made } = await pull(pipeline, registry);
    expect(made).toContain("only");
    expect(made).toContain("both");
    expect(runs.filter((id) => id === "both")).toHaveLength(2);
  });
});
