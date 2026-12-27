import { describe, expect, it } from "vite-plus/test";

import { TEMPLATES } from "#/features/pipelines/templates";
import { graphCells } from "#/features/studio/graph-cells";

function cellsOf(id: string) {
  const template = TEMPLATES.find((candidate) => candidate.id === id);
  if (!template) throw new Error("missing template");
  return graphCells(template.pipeline).map(({ id: node, column, row }) => [node, column, row]);
}

describe("graphCells", () => {
  it("puts the steps of a line beside each other", () => {
    expect(cellsOf("square-thumbnails")).toEqual([
      ["files", 0, 0],
      ["crop", 1, 0],
      ["resize", 2, 0],
      ["convert", 3, 0],
      ["output", 4, 0],
    ]);
  });

  it("puts branches under each other", () => {
    expect(cellsOf("webp-and-avif")).toEqual([
      ["files", 0, 0],
      ["rotate", 1, 0],
      ["resize", 2, 0],
      ["convert-webp", 3, 0],
      ["output-webp", 4, 0],
      ["convert-avif", 3, 1],
      ["output-avif", 4, 1],
    ]);
  });

  it("settles whatever order the connections are listed in", () => {
    const node = (id: string) => ({ id, type: "resize", settings: {}, position: { x: 0, y: 0 } });
    const join = (source: string, target: string) => ({ id: source + target, source, sourcePort: "out", target });
    const cells = graphCells({ nodes: ["a", "b", "c"].map(node), connections: [join("b", "c"), join("a", "b")] });
    expect(cells.map(({ column }) => column)).toEqual([0, 1, 2]);
  });
});
