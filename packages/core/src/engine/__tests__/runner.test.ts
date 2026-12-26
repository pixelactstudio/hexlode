import { describe, expect, it } from "vite-plus/test";
import { createInlineHost } from "../inline-host.ts";
import { createMemoryOutputStore } from "../memory-output-store.ts";
import { createMemoryStepCache } from "../memory-step-cache.ts";
import { createFlowPlan, type FlowOverlap, flowSource, type SourceItem } from "../flow.ts";
import { runPipeline } from "../runner.ts";
import type { AnyNodeDefinition, ItemType, Pipeline, RunEvent } from "../types.ts";
import { createMemorySpillStore } from "../stores.ts";
import {
  createTestRegistry,
  defineTestNode,
  pipelineOf,
  sourceNode,
  testItem,
  type TestPayload,
} from "./test-nodes.ts";

function sources(...items: [name: string, format?: string][]): SourceItem[] {
  return items.map(([name, format], index) => {
    const item = testItem(name, format, [index + 1, 7]);
    return { index, key: `file-${name}`, meta: item.meta, load: async () => item };
  });
}

function counter() {
  const calls: string[] = [];
  const passthrough = (type: string, extra: Partial<Parameters<typeof defineTestNode>[0]> = {}) =>
    defineTestNode({
      type,
      run: async (input, settings) => {
        if (input.mode !== "each") throw new Error("each only");
        calls.push(`${type}:${input.item.meta.name}`);
        if (settings.fail === input.item.meta.name) throw new Error("Corrupt image");
        const bytes = (input.item.payload as TestPayload).bytes;
        const factor = Number(settings.factor ?? 1);
        return [
          {
            port: "out",
            item: {
              meta: input.item.meta,
              payload: { bytes: bytes.map((value) => value * factor) },
            },
          },
        ];
      },
      ...extra,
    });
  return { calls, passthrough };
}

async function collect(
  run: Parameters<typeof runPipeline>[0],
): Promise<{ events: RunEvent[]; result: Awaited<ReturnType<typeof runPipeline>> }> {
  const events: RunEvent[] = [];
  const result = await runPipeline({
    ...run,
    onEvent: (event) => {
      events.push(event);
      run.onEvent?.(event);
    },
  });
  return { events, result };
}

function statuses(events: RunEvent[], nodeId: string) {
  return events
    .filter((event) => event.type === "node-item" && event.nodeId === nodeId)
    .map((event) => (event.type === "node-item" ? event.status : ""));
}

/** Files, then first, then middle and last, with side also after first. */
function sideBranchPipeline(factor: number) {
  return pipelineOf(
    [
      ["files", "source"],
      ["first", "first"],
      ["middle", "middle", { factor }],
      ["last", "last"],
      ["side", "side"],
    ],
    [
      ["files", "first"],
      ["first", "middle"],
      ["middle", "last"],
      ["first", "side"],
    ],
  );
}

/** Files, then first, second and third in a chain. */
function threeStepPipeline(factor: number) {
  return pipelineOf(
    [
      ["files", "source"],
      ["first", "first"],
      ["second", "second"],
      ["third", "third", { factor }],
    ],
    [
      ["files", "first"],
      ["first", "second"],
      ["second", "third"],
    ],
  );
}

describe("runPipeline", () => {
  it("streams each item through the whole pipeline before the next item starts", async () => {
    const { calls, passthrough } = counter();
    const registry = createTestRegistry([sourceNode, passthrough("a"), passthrough("b")]);
    const pipeline = pipelineOf(
      [
        ["files", "source"],
        ["a", "a"],
        ["b", "b"],
      ],
      [
        ["files", "a"],
        ["a", "b"],
      ],
    );
    await collect({
      pipeline,
      registry,
      sources: sources(["one.png"], ["two.png"]),
      host: createInlineHost({ registry, concurrency: 1 }),
    });
    expect(calls).toEqual(["a:one.png", "b:one.png", "a:two.png", "b:two.png"]);
  });

  it("counts skipped items separately from failed items and keeps other branches running", async () => {
    const { passthrough } = counter();
    const pngOnly = passthrough("png", { accepts: new Set<ItemType>(["image:png"]) });
    const registry = createTestRegistry([sourceNode, pngOnly, passthrough("any")]);
    const pipeline = pipelineOf(
      [
        ["files", "source"],
        ["png", "png", { fail: "bad.png" }],
        ["any", "any"],
      ],
      [
        ["files", "png"],
        ["files", "any"],
      ],
    );
    const { events, result } = await collect({
      pipeline,
      registry,
      sources: sources(["good.png"], ["photo.jpeg", "jpeg"], ["bad.png"]),
      host: createInlineHost({ registry }),
    });
    expect(statuses(events, "png")).toEqual(["processed", "skipped", "failed"]);
    expect(statuses(events, "any")).toEqual(["processed", "processed", "processed"]);
    expect(result.status).toBe("complete");
  });

  it("lets a node turn one image into many data items", async () => {
    const received: string[] = [];
    const split = defineTestNode({
      type: "split",
      produces: () => new Set<ItemType>(["data:json"]),
      run: async (input) => {
        if (input.mode !== "each") throw new Error("each only");
        return [0, 1, 2].map((part) => ({
          port: "out",
          item: {
            meta: {
              ...input.item.meta,
              kind: "data" as const,
              format: "json" as const,
              name: `${input.item.meta.name}-${part}.json`,
            },
            payload: { bytes: new TextEncoder().encode(JSON.stringify({ part })) },
          },
        }));
      },
    });
    const readData = defineTestNode({
      type: "read-data",
      accepts: new Set<ItemType>(["data:json"]),
      run: async (input) => {
        if (input.mode !== "each") throw new Error("each only");
        const text = new TextDecoder().decode((input.item.payload as TestPayload).bytes);
        received.push(`${input.item.meta.name}=${text}`);
        return [{ port: "out", item: input.item }];
      },
    });
    const registry = createTestRegistry([sourceNode, split, readData]);
    const pipeline = pipelineOf(
      [
        ["files", "source"],
        ["split", "split"],
        ["read", "read-data"],
      ],
      [
        ["files", "split"],
        ["split", "read"],
      ],
    );
    await collect({
      pipeline,
      registry,
      sources: sources(["a.png"]),
      host: createInlineHost({ registry }),
    });
    expect(received).toEqual(['a.png-0.json={"part":0}', 'a.png-1.json={"part":1}', 'a.png-2.json={"part":2}']);
  });

  it("waits for every upstream item before running a node that combines items", async () => {
    const order: string[] = [];
    const slow = defineTestNode({
      type: "slow",
      run: async (input) => {
        if (input.mode !== "each") throw new Error("each only");
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`slow:${input.item.meta.name}`);
        return [{ port: "out", item: input.item }];
      },
    });
    const join = defineTestNode({
      type: "join",
      mode: "all",
      produces: () => new Set<ItemType>(["document:pdf"]),
      run: async (input) => {
        if (input.mode !== "all") throw new Error("all only");
        const names: string[] = [];
        for await (const item of input.items) names.push(item.meta.name);
        order.push(`join:${names.join("+")}`);
        return [
          {
            port: "out",
            item: {
              meta: {
                kind: "document",
                format: "pdf",
                name: "combined.pdf",
                source: { size: 0, format: "pdf" },
              },
              payload: { bytes: new TextEncoder().encode(`%PDF ${names.length} pages`) },
            },
          },
        ];
      },
    });
    const readDocument = defineTestNode({
      type: "read-document",
      accepts: new Set<ItemType>(["document:pdf"]),
      run: async (input) => {
        if (input.mode !== "each") throw new Error("each only");
        order.push(new TextDecoder().decode((input.item.payload as TestPayload).bytes));
        return [{ port: "out", item: input.item }];
      },
    });
    const registry = createTestRegistry([sourceNode, slow, join, readDocument]);
    const pipeline = pipelineOf(
      [
        ["files", "source"],
        ["slow", "slow"],
        ["join", "join"],
        ["read", "read-document"],
      ],
      [
        ["files", "slow"],
        ["slow", "join"],
        ["join", "read"],
      ],
    );
    await collect({
      pipeline,
      registry,
      sources: sources(["1.png"], ["2.png"], ["3.png"]),
      host: createInlineHost({ registry, concurrency: 3 }),
    });
    expect(order.slice(0, 3).toSorted()).toEqual(["slow:1.png", "slow:2.png", "slow:3.png"]);
    expect(order.slice(3)).toEqual(["join:1.png+2.png+3.png", "%PDF 3 pages"]);
  });

  describe("combining nodes that pass their inputs on", () => {
    /** Waits for every item, then sends items with an odd first byte to `out`, others to `rest`. */
    const pick = defineTestNode({
      type: "pick",
      mode: "all",
      ports: ["out", "rest"],
      run: async (input) => {
        if (input.mode !== "all") throw new Error("all only");
        const results = [];
        let index = 0;
        for await (const item of input.items) {
          const odd = (item.payload as TestPayload).bytes[0] % 2 === 1;
          results.push({ port: odd ? "out" : "rest", input: index });
          index += 1;
        }
        return results;
      },
    });

    function setup() {
      const seen: { name: string; bytes: number[] }[] = [];
      const after = defineTestNode({
        type: "after",
        run: async (input) => {
          if (input.mode !== "each") throw new Error("each only");
          const { bytes } = input.item.payload as TestPayload;
          seen.push({ name: input.item.meta.name, bytes: [...bytes] });
          return [{ port: "out", item: input.item }];
        },
      });
      const registry = createTestRegistry([sourceNode, pick, after]);
      const pipeline = pipelineOf(
        [
          ["files", "source"],
          ["pick", "pick"],
          ["after", "after"],
        ],
        [
          ["files", "pick"],
          ["pick", "after"],
        ],
      );
      return { seen, registry, pipeline };
    }

    it("sends the items on unchanged, in order, still knowing their source file", async () => {
      const { seen, registry, pipeline } = setup();
      const { events } = await collect({
        pipeline,
        registry,
        sources: sources(["a.png"], ["b.png"], ["c.png"]),
        host: createInlineHost({ registry }),
      });
      // The test items hold [index + 1, 7], so a.png and c.png have odd first bytes.
      expect(seen).toEqual([
        { name: "a.png", bytes: [1, 7] },
        { name: "c.png", bytes: [3, 7] },
      ]);
      const after = events.flatMap((event) =>
        event.type === "node-item" && event.nodeId === "after" ? [event.source] : [],
      );
      expect(after).toEqual([0, 2]);
    });

    it("lets later nodes reuse their step cache for the items passed on", async () => {
      const { seen, registry, pipeline } = setup();
      const host = createInlineHost({ registry, cache: createMemoryStepCache() });
      const input = sources(["a.png"], ["b.png"], ["c.png"]);
      await collect({ pipeline, registry, sources: input, host });
      seen.length = 0;
      const { events } = await collect({ pipeline, registry, sources: input, host });
      expect(statuses(events, "pick")).toEqual(["cached"]);
      expect(statuses(events, "after")).toEqual(["cached", "cached"]);
      expect(seen).toEqual([]);
    });

    it("fails a per-item node that tries to pass its input on", async () => {
      const cheat = defineTestNode({ type: "cheat", run: async () => [{ port: "out", input: 0 }] });
      const registry = createTestRegistry([sourceNode, cheat]);
      const { events } = await collect({
        pipeline: pipelineOf(
          [
            ["files", "source"],
            ["cheat", "cheat"],
          ],
          [["files", "cheat"]],
        ),
        registry,
        sources: sources(["a.png"]),
        host: createInlineHost({ registry }),
      });
      expect(events).toContainEqual(
        expect.objectContaining({
          nodeId: "cheat",
          status: "failed",
          error: "Only combining nodes can pass their inputs on.",
        }),
      );
    });
  });

  it("runs only the changed node and the nodes after it when run again", async () => {
    const { calls, passthrough } = counter();
    const registry = createTestRegistry([
      sourceNode,
      passthrough("first"),
      passthrough("middle"),
      passthrough("last"),
      passthrough("side"),
    ]);
    const cache = createMemoryStepCache();
    const host = createInlineHost({ registry, cache });
    const input = sources(["a.png"], ["b.png"]);
    await collect({ pipeline: sideBranchPipeline(2), registry, sources: input, host });
    expect(calls).toHaveLength(8);

    calls.length = 0;
    const { events } = await collect({ pipeline: sideBranchPipeline(3), registry, sources: input, host });
    expect(calls.toSorted()).toEqual(["last:a.png", "last:b.png", "middle:a.png", "middle:b.png"]);
    expect(statuses(events, "first")).toEqual(["cached", "cached"]);
    expect(statuses(events, "side")).toEqual(["cached", "cached"]);

    calls.length = 0;
    await collect({ pipeline: sideBranchPipeline(3), registry, sources: input, host });
    expect(calls).toEqual([]);
  });

  it("reruns from the nearest earlier cached node when results were deleted", async () => {
    const { calls, passthrough } = counter();
    const registry = createTestRegistry([
      sourceNode,
      passthrough("first"),
      passthrough("second"),
      passthrough("third"),
    ]);
    const cache = createMemoryStepCache();
    const host = createInlineHost({ registry, cache });
    const input = sources(["a.png"]);
    await collect({ pipeline: threeStepPipeline(1), registry, sources: input, host });
    const secondEntry = cache.keys().find((key) => cache.entryOf(key)?.nodeType === "second");
    cache.delete(secondEntry as string);

    calls.length = 0;
    await collect({ pipeline: threeStepPipeline(2), registry, sources: input, host });
    expect(calls).toEqual(["second:a.png", "third:a.png"]);
  });

  it("evicts the least recently used results when the budget is full", async () => {
    const { calls, passthrough } = counter();
    const registry = createTestRegistry([sourceNode, passthrough("only")]);
    const cache = createMemoryStepCache({ budgetBytes: 4 });
    const host = createInlineHost({ registry, cache });
    const pipeline = pipelineOf(
      [
        ["files", "source"],
        ["only", "only"],
      ],
      [["files", "only"]],
    );
    await collect({ pipeline, registry, sources: sources(["a.png"], ["b.png"], ["c.png"]), host });
    expect(cache.usedBytes()).toBeLessThanOrEqual(4);
    calls.length = 0;
    await collect({ pipeline, registry, sources: sources(["b.png"], ["c.png"]), host });
    expect(calls).toEqual([]);
    await collect({ pipeline, registry, sources: sources(["a.png"]), host });
    expect(calls).toEqual(["only:a.png"]);
  });

  it("delivers what reaches an Output node and passes the same items on", async () => {
    const { calls, passthrough } = counter();
    const output = defineTestNode({
      type: "output",
      cacheable: false,
      run: async (input, _settings, context) => {
        if (input.mode !== "each") throw new Error("each only");
        await context.services.output?.write(
          context.nodeId,
          input.item.meta.name,
          (input.item.payload as TestPayload).bytes,
        );
        return [{ port: "out", item: input.item }];
      },
    });
    const delivering: AnyNodeDefinition = { ...output, delivers: true };
    const registry = createTestRegistry([sourceNode, delivering, passthrough("after")]);
    const pipeline = pipelineOf(
      [
        ["files", "source"],
        ["out", "output"],
        ["after", "after"],
      ],
      [
        ["files", "out"],
        ["out", "after"],
      ],
    );
    const host = createInlineHost({ registry });
    const { events } = await collect({
      pipeline,
      registry,
      sources: sources(["a.png"], ["a.png"]),
      host,
    });
    const delivery = events.find((event) => event.type === "delivery-ready");
    // Each file knows the source it came from, so results can show it beside its input.
    expect(delivery?.type === "delivery-ready" && delivery.delivery.files).toEqual([
      { name: "a.png", size: 2, source: 0 },
      { name: "a-2.png", size: 2, source: 1 },
    ]);
    expect(calls).toEqual(["after:a.png", "after:a.png"]);
  });

  it("stops on cancel and keeps finished items", async () => {
    const controller = new AbortController();
    const { calls, passthrough } = counter();
    const registry = createTestRegistry([sourceNode, passthrough("only")]);
    const pipeline = pipelineOf(
      [
        ["files", "source"],
        ["only", "only"],
      ],
      [["files", "only"]],
    );
    const { result } = await collect({
      pipeline,
      registry,
      sources: sources(["a.png"], ["b.png"], ["c.png"]),
      host: createInlineHost({ registry, concurrency: 1 }),
      signal: controller.signal,
      onEvent: (event: RunEvent) => {
        if (event.type === "item-finished") controller.abort();
      },
    });
    expect(result.status).toBe("cancelled");
    expect(calls).toEqual(["only:a.png"]);
  });
});

/** Passes every item on exactly as it came. */
const keep = defineTestNode({ type: "keep" });

type Encode = (name: string, bytes: Uint8Array) => Promise<Uint8Array>;

/** An Output node that encodes with `services.codecs`, as the product's Output does for raw pixels. */
function encodingOutput(encoded: string[]): AnyNodeDefinition {
  const node = defineTestNode({
    type: "output",
    cacheable: false,
    run: async (input, _settings, context) => {
      if (input.mode !== "each") throw new Error("each only");
      const { meta, payload } = input.item;
      const { bytes } = payload as TestPayload;
      encoded.push([...bytes].join(","));
      const encode = context.services.codecs as Encode | undefined;
      const file = encode ? await encode(meta.name, bytes) : bytes;
      context.warn({ code: "encoded", message: "Encoded." });
      await context.services.output?.write(context.nodeId, meta.name, file);
      return [{ port: "out", item: { meta, payload: { bytes: file } } }];
    },
  });
  return { ...node, delivers: true };
}

/** Files to `times-2`, `times-3` and `times-5`, each to Output. */
const threeBranches = pipelineOf(
  [
    ["files", "source"],
    ["x2", "times", { factor: 2 }],
    ["x3", "times", { factor: 3 }],
    ["x5", "times", { factor: 5 }],
    ["out", "output"],
  ],
  [
    ["files", "x2"],
    ["files", "x3"],
    ["files", "x5"],
    ["x2", "out"],
    ["x3", "out"],
    ["x5", "out"],
  ],
);

describe("items that pass through a node unchanged", () => {
  /** Files to `work` directly, and through `keep`. */
  const pipeline = pipelineOf(
    [
      ["files", "source"],
      ["keep", "keep"],
      ["work", "work"],
    ],
    [
      ["files", "work"],
      ["files", "keep"],
      ["keep", "work"],
    ],
  );

  it("keep their key, so later nodes reuse what they made of the same item", async () => {
    const { calls, passthrough } = counter();
    const registry = createTestRegistry([sourceNode, keep, passthrough("work")]);
    const host = createInlineHost({ registry, cache: createMemoryStepCache() });
    const input = sources(["a.png"]);
    const { events } = await collect({ pipeline, registry, sources: input, host });
    expect(calls).toEqual(["work:a.png"]);
    expect(statuses(events, "work")).toEqual(["processed", "cached"]);
    calls.length = 0;
    // The cached path forwards the same key as the first run did.
    const again = await collect({ pipeline, registry, sources: input, host });
    expect(statuses(again.events, "keep")).toEqual(["cached"]);
    expect(calls).toEqual([]);
  });

  it("get a new key when the node changed the name", async () => {
    const { calls, passthrough } = counter();
    const rename = defineTestNode({
      type: "keep",
      run: async (input) => {
        if (input.mode !== "each") throw new Error("each only");
        return [{ port: "out", item: { ...input.item, meta: { ...input.item.meta, name: "b.png" } } }];
      },
    });
    const registry = createTestRegistry([sourceNode, rename, passthrough("work")]);
    const host = createInlineHost({ registry, cache: createMemoryStepCache() });
    await collect({ pipeline, registry, sources: sources(["a.png"]), host });
    expect(calls).toEqual(["work:a.png", "work:b.png"]);
  });

  it("still count twice at a node that combines items", async () => {
    const counts: number[] = [];
    const join = defineTestNode({
      type: "work",
      mode: "all",
      run: async (input) => {
        if (input.mode !== "all") throw new Error("all only");
        let seen = 0;
        for await (const item of input.items) if (item) seen += 1;
        counts.push(seen);
        return [];
      },
    });
    const registry = createTestRegistry([sourceNode, keep, join]);
    await collect({ pipeline, registry, sources: sources(["a.png"]), host: createInlineHost({ registry }) });
    expect(counts).toEqual([2]);
  });
});

describe("Output nodes", () => {
  it("encode an item that arrives by two paths once, and deliver both files", async () => {
    const encoded: string[] = [];
    const registry = createTestRegistry([sourceNode, keep, encodingOutput(encoded)]);
    const { events, result } = await collect({
      pipeline: pipelineOf(
        [
          ["files", "source"],
          ["keep", "keep"],
          ["out", "output"],
        ],
        [
          ["files", "out"],
          ["files", "keep"],
          ["keep", "out"],
        ],
      ),
      registry,
      sources: sources(["a.png"]),
      host: createInlineHost({ registry }),
    });
    expect(encoded).toEqual(["1,7"]);
    expect(result.deliveries[0].files).toEqual([
      { name: "a.png", size: 2, source: 0 },
      { name: "a-2.png", size: 2, source: 0 },
    ]);
    expect(statuses(events, "out")).toEqual(["processed", "processed"]);
    expect(events.filter((event) => event.type === "node-warning")).toHaveLength(2);
  });
});

describe("step cache entries of raw results", () => {
  it("leave out what is quicker to make again, and rebuild it when a later node needs it", async () => {
    const { calls, passthrough } = counter();
    const cheap = passthrough("first", {
      run: async (input) => {
        if (input.mode !== "each") throw new Error("each only");
        calls.push("first");
        const { bytes } = input.item.payload as TestPayload;
        const meta = { ...input.item.meta, size: undefined };
        return [{ port: "out", item: { meta, payload: { bytes: bytes.map((value) => value + 1) } } }];
      },
    });
    const registry = createTestRegistry([sourceNode, cheap, passthrough("second"), passthrough("third")]);
    const cache = { ...createMemoryStepCache(), keeps: () => false };
    const host = createInlineHost({ registry, cache });
    const input = sources(["a.png"]);
    await collect({ pipeline: threeStepPipeline(1), registry, sources: input, host });
    const outputsOf = (type: string) =>
      cache.keys().flatMap((key) => {
        const entry = cache.entryOf(key);
        return entry?.nodeType === type ? entry.outputs : [];
      });
    expect(outputsOf("first")).toMatchObject([{ rebuild: true }]);
    expect(cache.usedBytes()).toBe(0);

    calls.length = 0;
    const { events } = await collect({ pipeline: threeStepPipeline(2), registry, sources: input, host });
    expect(calls).toEqual(["first", "second:a.png", "third:a.png"]);
    expect(events).toContainEqual(expect.objectContaining({ nodeId: "first", recomputed: true }));
  });
});

/** Runs one source with an encoder on "another thread" that finishes when the test says so. */
function startFlow(pipeline: Pipeline, overlap: Pick<FlowOverlap, "limit">, options: { lends?: boolean } = {}) {
  const encoded: string[] = [];
  const { calls, passthrough } = counter();
  const registry = createTestRegistry([sourceNode, passthrough("times"), encodingOutput(encoded)]);
  const output = createMemoryOutputStore();
  const pending: { bytes: string; finish: () => void; fail: () => void }[] = [];
  const events: RunEvent[] = [];
  const [source] = sources(["a.png"]);
  const done = flowSource(
    {
      plan: createFlowPlan(pipeline, registry),
      services: { output },
      spill: createMemorySpillStore(),
      signal: new AbortController().signal,
      emit: (event) => events.push(event),
      overlap: {
        ...overlap,
        services: (services, { handedOver }) => {
          const encode: Encode = (_name, bytes) =>
            new Promise((resolve, reject) => {
              pending.push({
                bytes: [...bytes].join(","),
                finish: () => resolve(bytes),
                fail: () => reject(new Error("The encoder failed.")),
              });
              if (options.lends !== false) handedOver();
            });
          return { ...services, codecs: encode };
        },
      },
    },
    source,
    source.load as NonNullable<SourceItem["load"]>,
  );
  const written = () => output.files("out").map(({ bytes }) => [...bytes].join(","));
  return { calls, done, events, pending, written };
}

const idle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("branches that overlap the walk", () => {
  it("start later branches while earlier ones encode, and write files in the order of the walk", async () => {
    const flow = startFlow(threeBranches, { limit: 3 });
    await idle();
    expect(flow.pending.map(({ bytes }) => bytes)).toEqual(["2,14", "3,21", "5,35"]);
    flow.pending[2].finish();
    flow.pending[1].finish();
    await idle();
    expect(flow.written()).toEqual([]);
    flow.pending[0].finish();
    await flow.done;
    expect(flow.written()).toEqual(["2,14", "3,21", "5,35"]);
  });

  it("have no more unfinished branches than the limit", async () => {
    const flow = startFlow(threeBranches, { limit: 2 });
    await idle();
    expect(flow.pending).toHaveLength(2);
    expect(flow.calls).toHaveLength(2);
    flow.pending[1].finish();
    flow.pending[0].finish();
    await idle();
    expect(flow.pending).toHaveLength(3);
    flow.pending[2].finish();
    await flow.done;
    expect(flow.written()).toHaveLength(3);
  });

  it("run one after another when no thread takes the work", async () => {
    const flow = startFlow(threeBranches, { limit: 3 }, { lends: false });
    for (const count of [1, 2, 3]) {
      await idle();
      expect(flow.pending).toHaveLength(count);
      flow.pending[count - 1].finish();
    }
    await flow.done;
    expect(flow.written()).toHaveLength(3);
  });

  it("fail alone, and the flow ends once every branch has", async () => {
    const flow = startFlow(threeBranches, { limit: 3 });
    let ended = false;
    void flow.done.then(() => {
      ended = true;
    });
    await idle();
    flow.pending[0].fail();
    flow.pending[1].finish();
    await idle();
    expect(ended).toBe(false);
    flow.pending[2].finish();
    await flow.done;
    expect(flow.written()).toEqual(["3,21", "5,35"]);
    expect(statuses(flow.events, "out").toSorted()).toEqual(["failed", "processed", "processed"]);
  });

  it("end when a later branch reaches Output with the same item before an earlier one", async () => {
    // Without a step cache both branches make the same item themselves.
    const twice = pipelineOf(
      [
        ["files", "source"],
        ["one", "slow", { factor: 2 }],
        ["two", "slow", { factor: 2 }],
        ["out", "output"],
      ],
      [
        ["files", "one"],
        ["files", "two"],
        ["one", "out"],
        ["two", "out"],
      ],
    );
    const waits: (() => void)[] = [];
    const slow = defineTestNode({
      type: "slow",
      run: async (input, _settings, context) => {
        if (input.mode !== "each") throw new Error("each only");
        const { meta, payload } = input.item;
        const bytes = await (context.services.codecs as Encode)(meta.name, (payload as TestPayload).bytes);
        return [{ port: "out", item: { meta, payload: { bytes: bytes.slice() } } }];
      },
    });
    const registry = createTestRegistry([sourceNode, slow, encodingOutput([])]);
    const output = createMemoryOutputStore();
    const [source] = sources(["a.png"]);
    const done = flowSource(
      {
        plan: createFlowPlan(twice, registry),
        services: { output },
        spill: createMemorySpillStore(),
        signal: new AbortController().signal,
        emit: () => {},
        overlap: {
          limit: 2,
          services: (services, { handedOver }) => {
            const encode: Encode = (_name, bytes) => {
              // Only the first two encodes, one for each branch, wait for the test.
              if (waits.length === 2) return Promise.resolve(bytes);
              handedOver();
              return new Promise((resolve) => waits.push(() => resolve(bytes)));
            };
            return { ...services, codecs: encode };
          },
        },
      },
      source,
      source.load as NonNullable<SourceItem["load"]>,
    );
    await idle();
    expect(waits).toHaveLength(2);
    waits[1]();
    await idle();
    waits[0]();
    await done;
    expect(output.files("out")).toHaveLength(2);
  });
});

describe("duplicate delivered names", () => {
  it("are numbered in input order, not in the order the images finished", async () => {
    const output = createMemoryOutputStore();
    await output.write("out", "photo.jpg", Uint8Array.of(2), 1);
    await output.write("out", "photo.jpg", Uint8Array.of(1), 0);
    const delivery = await output.deliver("out");
    expect(delivery.files.map(({ name, source }) => [name, source])).toEqual([
      ["photo.jpg", 0],
      ["photo-2.jpg", 1],
    ]);
  });
});

