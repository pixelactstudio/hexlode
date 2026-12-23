/**
 * Works out a live preview before it is rendered: what the pipeline makes of an image, how large a
 * copy can be rendered quickly, and what the result says about the file a run would save.
 */
import { createFlowPlan, estimateRun, type ItemMeta, type NodeRegistry } from "@hexlode/core/engine";
import { displaySize } from "@hexlode/core/images";
import { itemType, type Pipeline, type ResizeSettings } from "@hexlode/format";
import type { NodePreview } from "#/features/previews/previewer";
import { COPY_EDGES, RENDER_BUDGET_MS } from "#/features/tool-workspace/constants";

type Settings = Record<string, unknown>;

/** What a preview says about the file a run would save. */
export interface OutputFacts {
  format?: string;
  width?: number;
  height?: number;
  size?: number;
  /** The preview worked on a smaller copy, so the size is an estimate. */
  approximate: boolean;
}

/**
 * The items that leave `nodeId` for an image, worked out from its facts alone, or null when a node
 * on the way has to see the pixels first.
 */
export function expectedAt(
  pipeline: Pipeline,
  registry: NodeRegistry,
  meta: ItemMeta,
  nodeId: string,
): ItemMeta[] | null {
  const plan = createFlowPlan(pipeline, registry);
  if (nodeId === plan.filesId) return [meta];
  const found: ItemMeta[] = [];
  let known = true;
  const forward = (from: string, port: string, item: ItemMeta) => {
    for (const connection of plan.nodes.get(from)?.outgoing.get(port) ?? []) visit(connection.target, item);
  };
  const visit = (id: string, item: ItemMeta) => {
    const planned = plan.nodes.get(id);
    if (!planned?.accepts.has(itemType(item.kind, item.format))) return;
    const outputs = planned.definition.simulate?.(planned.settings, item);
    if (!outputs) {
      known = false;
      return;
    }
    for (const output of outputs) {
      if (id === nodeId) found.push(output.meta);
      else forward(id, output.port, output.meta);
    }
  };
  forward(plan.filesId, "out", meta);
  return known ? found : null;
}

/** An image's facts once scaled down to a longest edge. Never enlarges. */
function copyOf(meta: ItemMeta, edge: number | null): ItemMeta {
  const width = meta.width ?? 1;
  const height = meta.height ?? 1;
  const scale = edge === null ? 1 : Math.min(1, edge / Math.max(width, height));
  if (scale === 1) return meta;
  return {
    ...meta,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    size: undefined,
  };
}

/** Milliseconds a render of the pipeline takes on one image, by the engine's cost model. */
export function renderMs(pipeline: Pipeline, registry: NodeRegistry, meta: ItemMeta, speedFactor: number) {
  const sources = [{ key: "preview", meta }];
  return estimateRun({ pipeline, registry, sources, workers: 1, speedFactor }).seconds * 1000;
}

/**
 * The longest edge to preview an image at: null for the file at full size, or the largest copy
 * that renders within the budget.
 */
export function chooseEdge(meta: ItemMeta, msAt: (meta: ItemMeta) => number, budget = RENDER_BUDGET_MS) {
  if (msAt(meta) <= budget) return null;
  const longest = Math.max(meta.width ?? 0, meta.height ?? 0);
  const smaller = COPY_EDGES.filter((edge) => edge < longest);
  return smaller.find((edge) => msAt(copyOf(meta, edge)) <= budget) ?? smaller.at(-1) ?? null;
}

const areaOf = (meta: { width?: number; height?: number }) => (meta.width ?? 0) * (meta.height ?? 0);

/**
 * The pipeline to render on a smaller copy. Settings in pixels or bytes shrink with it where the
 * result would otherwise look different: a box keeps its shape against the image, and a target file
 * size keeps the quality it leads to at full size.
 */
export function previewPipeline(
  pipeline: Pipeline,
  registry: NodeRegistry,
  meta: ItemMeta,
  edge: number | null,
): Pipeline {
  const copy = copyOf(meta, edge);
  if (copy === meta) return pipeline;
  const scale = Math.max(copy.width ?? 1, copy.height ?? 1) / Math.max(meta.width ?? 1, meta.height ?? 1);
  const pixels = (value: number) => Math.max(1, Math.round(value * scale));
  const change = (
    from: Pipeline,
    type: string,
    settingsFor: (settings: Settings, id: string) => Settings,
  ): Pipeline => ({
    ...from,
    nodes: from.nodes.map((node) => {
      const definition = node.type === type ? registry.get(type) : undefined;
      if (!definition) return node;
      return { ...node, settings: settingsFor(definition.parseSettings(node.settings), node.id) };
    }),
  });
  const boxed = change(pipeline, "resize", (settings) => {
    const { mode, fit, width, height } = settings as ResizeSettings;
    if (mode !== "box" || fit === "fit") return settings;
    return { ...settings, width: pixels(width), height: pixels(height) };
  });
  return change(boxed, "compress-to-size", (settings, id) => {
    const full = expectedAt(pipeline, registry, meta, id)?.[0] ?? meta;
    const small = expectedAt(boxed, registry, copy, id)?.[0] ?? copy;
    const { targetKilobytes } = settings as { targetKilobytes: number };
    return { ...settings, targetKilobytes: Math.max(1, (targetKilobytes * areaOf(small)) / (areaOf(full) || 1)) };
  });
}

/** Whether the pipeline is one Convert that keeps the original when the new file is no smaller. */
function keepsSmaller(pipeline: Pipeline) {
  const steps = pipeline.nodes.filter((node) => node.type !== "files" && node.type !== "output");
  const [step] = steps;
  return steps.length === 1 && step?.settings.format === "original" && step.settings.keepSmaller === true;
}

/**
 * The saved file's facts from what reached the Output node. Dimensions are always the real ones; a
 * size measured on a smaller copy is scaled by area.
 */
export function outputFacts({
  preview,
  pipeline,
  expected,
  meta,
  edge,
}: {
  preview: NodePreview;
  pipeline: Pipeline;
  /** What the engine expects at the Output node, when it can tell without the pixels. */
  expected: ItemMeta | undefined;
  meta: ItemMeta;
  edge: number | null;
}): OutputFacts {
  const { format, size, width, height } = preview;
  if (!width || !height) return { format, size, approximate: edge !== null };
  const copy = copyOf(meta, edge);
  const isCopy = copy !== meta;
  const scale = (meta.width ?? 1) / (copy.width ?? 1);
  const full = expected
    ? displaySize(expected)
    : { width: Math.round(width * scale), height: Math.round(height * scale) };
  let bytes = size;
  if (isCopy && size !== undefined) {
    bytes = Math.round((size * areaOf(full)) / (width * height));
    if (keepsSmaller(pipeline) && meta.size !== undefined) bytes = Math.min(bytes, meta.size);
  }
  return { format, ...full, size: bytes, approximate: isCopy };
}
