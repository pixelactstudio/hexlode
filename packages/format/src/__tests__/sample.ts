import type { Pipeline, PipelineNode } from "../types.ts";

export const node = (id: string, type: string, settings: Record<string, unknown> = {}): PipelineNode => ({
  id,
  type,
  settings,
  position: { x: 0, y: 0 },
});

/** Files, then each node in turn, joined on their main output. */
export function chain(...steps: [type: string, settings?: Record<string, unknown>][]): Pipeline {
  const nodes = [node("files", "files"), ...steps.map(([type, settings], index) => node(`n${index}`, type, settings))];
  const connections = nodes.slice(1).map((target, index) => {
    const source = nodes[index]?.id ?? "files";
    return { id: `${source}-out-${target.id}`, source, sourcePort: "out", target: target.id };
  });
  return { nodes, connections };
}

/** Resize, convert to WebP and save: the shape of most pipelines people build. */
export const WEB_READY = chain(
  ["resize", { longestEdge: 1600 }],
  ["convert", { format: "webp" }],
  ["output", { destination: "zip" }],
);

export const SHA = "a".repeat(64);
export const OTHER_SHA = "b".repeat(64);
