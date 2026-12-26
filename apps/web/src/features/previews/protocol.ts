import { z } from "zod";

/** What the Viewer shows: the output alone, split against a reference, or where they differ. */
export const viewModeSchema = z.enum(["output", "compare", "diff"]);
/** The reference: the sample as it entered the pipeline, or what the node received. */
export const viewAgainstSchema = z.enum(["sample", "input"]);

export const previewRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sample"),
    requestId: z.number().int(),
    file: z.custom<Blob>((value) => value instanceof Blob),
    name: z.string(),
    /** Names the sample in step cache keys, the same in a worker that takes over. */
    key: z.string(),
    /** The longest edge of the working copy; null keeps the file at full size. */
    edge: z.number().int().positive().nullable(),
  }),
  z.object({
    type: z.literal("render"),
    requestId: z.number().int(),
    pipeline: z.object({
      nodes: z.array(z.object({ id: z.string(), type: z.string() }).loose()),
      connections: z.array(z.object({ id: z.string() }).loose()),
    }),
    /** The node to have ready first. */
    focus: z.string().optional(),
  }),
  /** Answered at once, unless the worker is inside a long step. */
  z.object({ type: z.literal("ping"), requestId: z.number().int() }),
  /** One node's output from the last render, at the size of the sample, for the Viewer. */
  z.object({
    type: z.literal("view"),
    requestId: z.number().int(),
    nodeId: z.string(),
    mode: viewModeSchema,
    against: viewAgainstSchema,
  }),
]);

export type PreviewRequest = z.infer<typeof previewRequestSchema>;

const blob = z.custom<Blob>((value) => value instanceof Blob);

/** Set when an error is a bug rather than an expected failure, for error reports. */
const fault = z.object({ name: z.string(), message: z.string(), stack: z.string().optional() }).optional();

export const nodePreviewSchema = z.object({
  nodeId: z.string(),
  /** Names what the preview shows: the same key means the same output. Absent when nothing came out. */
  key: z.string().optional(),
  status: z.enum(["processed", "cached", "skipped", "failed"]),
  format: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  size: z.number().optional(),
  thumbnail: blob.optional(),
  /** The start of the first data item the node made, such as JSON, CSS or HTML. */
  text: z.string().optional(),
  error: z.string().optional(),
  fault,
  warnings: z.array(z.string()),
});

export type NodePreview = z.infer<typeof nodePreviewSchema>;

/** Set once a codec failed to load in the worker, which keeps that failure: it needs replacing. */
const stale = z.boolean().optional();

export const previewResponseSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sample"),
    requestId: z.number(),
    name: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    format: z.string().optional(),
    error: z.string().optional(),
    stale,
  }),
  z.object({
    type: z.literal("render"),
    requestId: z.number(),
    nodes: z.array(nodePreviewSchema),
    error: z.string().optional(),
    fault,
    stale,
  }),
  /** One node of a render in progress. */
  z.object({ type: z.literal("node"), requestId: z.number(), node: nodePreviewSchema }),
  z.object({ type: z.literal("ping"), requestId: z.number() }),
  z.object({
    type: z.literal("view"),
    requestId: z.number(),
    nodeId: z.string(),
    stale,
    /** The node's first image, no larger than the Viewer's edge. */
    image: blob.optional(),
    /** Compare and diff: the image the output is set against. */
    reference: blob.optional(),
    /** Diff: changed pixels marked from faint red to solid yellow, unchanged ones transparent. */
    diff: blob.optional(),
    changed: z.number().optional(),
    total: z.number().optional(),
    /** The largest difference in one channel, 0 to 255. */
    max: z.number().optional(),
    /** The reference had another size, so the diff compares a copy scaled to match. */
    scaled: z.boolean().optional(),
    error: z.string().optional(),
  }),
]);

export type ViewMode = z.infer<typeof viewModeSchema>;
export type ViewAgainst = z.infer<typeof viewAgainstSchema>;
export type NodeView = Omit<Extract<PreviewResponse, { type: "view" }>, "type" | "requestId">;

export type PreviewResponse = z.infer<typeof previewResponseSchema>;

/** A preview of one file, for files the browser cannot show itself. */
export const thumbnailRequestSchema = z.object({
  id: z.number().int(),
  file: blob,
  name: z.string(),
  edge: z.number().int().positive(),
});

export type ThumbnailRequest = z.infer<typeof thumbnailRequestSchema>;

export const thumbnailResponseSchema = z.object({
  id: z.number().int(),
  /** A PNG of the image, upright and no larger than the edge. */
  image: blob.optional(),
  error: z.string().optional(),
  stale,
});

export type ThumbnailResponse = z.infer<typeof thumbnailResponseSchema>;
