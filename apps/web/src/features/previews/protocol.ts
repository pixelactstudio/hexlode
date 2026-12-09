import { customNodeManifestSchema, MAX_CUSTOM_NODES, SHA256_HEX } from "@hexlode/format";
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
  }),
  z.object({
    type: z.literal("render"),
    requestId: z.number().int(),
    pipeline: z.object({
      nodes: z.array(z.object({ id: z.string(), type: z.string() }).loose()),
      connections: z.array(z.object({ id: z.string() }).loose()),
    }),
    /**
     * The custom nodes the pipeline uses, already checked by the page. A module's bytes come with
     * the first render that uses it; the worker keeps the compiled module after that.
     */
    customNodes: z
      .array(
        z.object({
          sha256: z.string().regex(SHA256_HEX),
          manifest: customNodeManifestSchema,
          module: z.instanceof(Uint8Array).optional(),
        }),
      )
      .max(MAX_CUSTOM_NODES)
      .optional(),
  }),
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

export const nodePreviewSchema = z.object({
  nodeId: z.string(),
  status: z.enum(["processed", "cached", "skipped", "failed"]),
  format: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  size: z.number().optional(),
  thumbnail: blob.optional(),
  /** The start of the first data item the node made, such as JSON, CSS or HTML. */
  text: z.string().optional(),
  error: z.string().optional(),
  warnings: z.array(z.string()),
});

export type NodePreview = z.infer<typeof nodePreviewSchema>;

export const previewResponseSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sample"),
    requestId: z.number(),
    name: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    format: z.string().optional(),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal("render"),
    requestId: z.number(),
    nodes: z.array(nodePreviewSchema),
    error: z.string().optional(),
    /** A newer render replaced this one before it started. */
    superseded: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("view"),
    requestId: z.number(),
    nodeId: z.string(),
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
    superseded: z.boolean().optional(),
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
});

export type ThumbnailResponse = z.infer<typeof thumbnailResponseSchema>;
