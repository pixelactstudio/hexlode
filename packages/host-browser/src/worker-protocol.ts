/**
 * Messages between the main thread and engine workers. Both sides validate what they receive.
 */
import { customNodeManifestSchema, MAX_CUSTOM_NODES, pipelineSchema, SHA256_HEX } from "@hexlode/format";
import { z } from "zod";

const meta = z.object({
  kind: z.enum(["image", "data", "document"]),
  format: z.string(),
  name: z.string(),
  size: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  orientation: z.number().optional(),
  source: z.object({
    size: z.number(),
    format: z.string(),
    width: z.number().optional(),
    height: z.number().optional(),
  }),
});

export const workerRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("begin"),
    runId: z.string().min(1),
    pipeline: pipelineSchema,
    stepCache: z.boolean(),
    /** The modules of the custom nodes the pipeline uses, already checked by the page. */
    customNodes: z
      .array(
        z.object({
          sha256: z.string().regex(SHA256_HEX),
          manifest: customNodeManifestSchema,
          // Any Uint8Array, whatever buffer backs it: the worker copies the bytes before compiling.
          module: z.custom<Uint8Array>((value) => value instanceof Uint8Array, "Expected a Uint8Array"),
        }),
      )
      .max(MAX_CUSTOM_NODES)
      .optional(),
  }),
  z.object({
    type: z.literal("source"),
    taskId: z.string().min(1),
    source: z.object({
      index: z.number().int().nonnegative(),
      key: z.string().min(1),
      meta,
      file: z.custom<Blob>((value) => value instanceof Blob),
    }),
  }),
  z.object({ type: z.literal("combining"), taskId: z.string().min(1), nodeId: z.string().min(1) }),
]);

const stepCacheEntry = z.object({
  nodeType: z.string(),
  outputs: z.array(
    z.object({
      port: z.string(),
      key: z.string(),
      meta,
      reusesInput: z.boolean(),
      input: z.number().int().nonnegative().optional(),
    }),
  ),
});

export const workerResponseSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("event"),
    taskId: z.string(),
    event: z.object({ type: z.string() }).loose(),
  }),
  z.object({ type: z.literal("cache-used"), key: z.string() }),
  z.object({
    type: z.literal("cache-stored"),
    key: z.string(),
    bytes: z.number().nonnegative(),
    entry: stepCacheEntry,
  }),
  z.object({
    type: z.literal("output"),
    written: z.object({
      nodeId: z.string(),
      name: z.string(),
      file: z.string(),
      size: z.number().nonnegative(),
      source: z.number().int().nonnegative().optional(),
    }),
  }),
  z.object({ type: z.literal("done"), taskId: z.string() }),
  z.object({ type: z.literal("failed"), taskId: z.string(), message: z.string() }),
]);

export type WorkerRequest = z.infer<typeof workerRequestSchema>;
export type WorkerResponse = z.infer<typeof workerResponseSchema>;
