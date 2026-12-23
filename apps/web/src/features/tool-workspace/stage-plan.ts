/** Chooses what the stage shows, from the pipeline and the shapes of the images. */
import type { Pipeline, PipelineNode } from "@hexlode/format";
import { SHAPE_TOLERANCE } from "#/features/tool-workspace/constants";

/**
 * How the stage shows an image: the crop frame over the original, the metadata a file holds, the
 * page of a PDF, or the image before and after.
 */
type StagePlan =
  | { kind: "crop" | "metadata"; node: PipelineNode }
  /** `imageNodeId` is the node whose image goes on the page. */
  | { kind: "pdf"; node: PipelineNode; imageNodeId: string }
  | { kind: "image" };

export function stagePlan(pipeline: Pipeline, outputNodeId: string): StagePlan {
  const steps = pipeline.nodes.filter((node) => node.type !== "files" && node.type !== "output");
  const [step] = steps;
  if (steps.length === 1 && step?.type === "crop") return { kind: "crop", node: step };
  if (steps.length === 1 && step?.type === "strip-metadata") return { kind: "metadata", node: step };
  const feeding = (id: string) => pipeline.connections.filter((connection) => connection.target === id);
  const last = feeding(outputNodeId);
  const pdf = last.length === 1 ? pipeline.nodes.find((node) => node.id === last[0].source) : undefined;
  const pages = pdf?.type === "images-to-pdf" ? feeding(pdf.id) : [];
  if (pdf && pages.length === 1) return { kind: "pdf", node: pdf, imageNodeId: pages[0].source };
  return { kind: "image" };
}

/** Nodes that make several files from one image. */
const MANY_FILES = new Set(["favicon", "responsive-set"]);

export function makesSeveralFiles(pipeline: Pipeline) {
  return pipeline.nodes.some((node) => MANY_FILES.has(node.type));
}

interface Shape {
  width: number;
  height: number;
}

/**
 * How to set an image against its original. A split needs both to have the same shape; otherwise a
 * switch shows one at a time.
 */
export function comparisonOf(before: Shape, after: Shape): "split" | "switch" {
  const difference = Math.abs((before.width * after.height) / (before.height * after.width) - 1);
  if (difference <= SHAPE_TOLERANCE) return "split";
  // On a small image one pixel of rounding is more than the tolerance.
  const height = (after.width * before.height) / before.width;
  return Math.abs(height - after.height) <= 1 ? "split" : "switch";
}
