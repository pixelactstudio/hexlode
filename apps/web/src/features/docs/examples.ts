/** The pipelines the docs and guides show, which open in the Studio as they are. */
import { type NamedPipeline, NODE_CATALOGUE, type PipelineNode } from "@hexlode/format";

type Step = [type: string, settings?: Record<string, unknown>];

/** Each pipeline's steps between Files and Output. Settings left out keep their defaults. */
const STEPS = {
  "web-photos": {
    name: "Web photos",
    steps: [["resize", { longestEdge: 1600 }], ["strip-metadata"], ["convert", { format: "webp" }]],
  },
  "fit-200-kb": {
    name: "Photos under 200 KB",
    steps: [
      ["resize", { longestEdge: 2000 }],
      ["compress-to-size", { targetKilobytes: 200, format: "jpeg" }],
    ],
  },
  "product-photos": {
    name: "Product photos",
    steps: [
      ["auto-trim", { tolerance: 40 }],
      ["pad", { aspect: "1:1", margin: 5 }],
      ["resize", { longestEdge: 1200 }],
      ["convert", { format: "webp" }],
    ],
  },
  avatar: {
    name: "Profile picture",
    steps: [
      ["crop", { aspect: "1:1" }],
      ["resize", { longestEdge: 512 }],
      ["convert", { format: "webp" }],
    ],
  },
  "no-location": {
    name: "Remove location",
    steps: [["strip-metadata", { mode: "location" }]],
  },
  "heic-to-jpeg": {
    name: "HEIC to JPEG",
    steps: [["convert", { format: "jpeg", jpeg: { quality: 90 } }]],
  },
  carousel: {
    name: "Carousel",
    steps: [
      ["crop", { aspect: "custom", customWidth: 12, customHeight: 5 }],
      ["split", { columns: 3 }],
      ["resize", { mode: "box", width: 1080, height: 1350 }],
      ["convert", { format: "jpeg", jpeg: { quality: 90 } }],
    ],
  },
  "signed-photos": {
    name: "Signed photos",
    steps: [["text-watermark"], ["set-copyright"]],
  },
  responsive: {
    name: "Responsive images",
    steps: [["strip-metadata"], ["responsive-set"]],
  },
} satisfies Record<string, { name: string; steps: Step[] }>;

export type ExampleId = keyof typeof STEPS;
export const EXAMPLE_IDS = Object.keys(STEPS) as ExampleId[];

/** Room between two nodes on the Studio's canvas. */
const COLUMN = 320;

export function examplePipeline(id: ExampleId): NamedPipeline {
  const { name, steps } = STEPS[id];
  const all: Step[] = [["files"], ...(steps as Step[]), ["output"]];
  const nodes: PipelineNode[] = all.map(([type, settings], index) => ({
    id: type,
    type,
    settings: NODE_CATALOGUE.get(type)?.parseSettings(settings) ?? {},
    position: { x: index * COLUMN, y: 0 },
  }));
  const connections = nodes.slice(1).map((node, index) => ({
    id: `${nodes[index]?.id}-${node.id}`,
    source: nodes[index]?.id ?? "",
    sourcePort: "out",
    target: node.id,
  }));
  return { name, pipeline: { nodes, connections } };
}
