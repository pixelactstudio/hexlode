/**
 * Messages between the main thread and engine workers. Both sides validate what they receive.
 */
import { pipelineSchema } from "@hexlode/format";
import type { EncodeOptions, Pixels } from "@hexlode/core/images";
import { z } from "zod";

const encodeSettings = z.object({
  format: z.enum(["jpeg", "webp", "avif", "jxl", "png", "qoi"]),
  options: z.record(z.string(), z.union([z.number(), z.boolean(), z.string()])),
});

function isPixels(value: unknown): value is Pixels {
  if (typeof value !== "object" || value === null) return false;
  const { data, width, height } = value as Partial<Pixels>;
  return (
    data instanceof Uint8ClampedArray &&
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    data.byteLength > 0 &&
    data.byteLength === Number(width) * Number(height) * 4
  );
}

const workId = z.string().min(1);

/** An encode on its way from the worker that needs it, through the main thread, to an idle one. */
const encodeMessage = z.object({
  type: z.literal("encode"),
  workId,
  settings: z.custom<EncodeOptions>((value) => encodeSettings.safeParse(value).success),
  pixels: z.custom<Pixels>(isPixels),
});

/** The result on its way back. `ms` is how long the encode took. */
const encodedMessage = z.object({
  type: z.literal("encoded"),
  workId,
  bytes: z.custom<Uint8Array>((value) => value instanceof Uint8Array),
  ms: z.number().nonnegative(),
});

const fault = z.object({ name: z.string(), message: z.string(), stack: z.string().optional() });

/** Set once a codec failed to load in the worker, which keeps that failure: it needs replacing. */
const stale = z.boolean().optional();

const encodeFailedMessage = z.object({
  type: z.literal("encode-failed"),
  workId,
  message: z.string(),
  fault: fault.optional(),
  stale,
});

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
    /** The page found storage blocked, so this worker keeps the run's files in memory too. */
    inMemory: z.boolean().optional(),
    /** How many workers the run has, this one included. */
    workers: z.number().int().positive(),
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
  encodeMessage,
  /** An idle worker waits for the encode this worker offered. */
  z.object({ type: z.literal("lent"), workId }),
  /** No worker is idle, or the one that was lent is gone: the worker encodes by itself. */
  z.object({ type: z.literal("declined"), workId }),
  encodedMessage,
  encodeFailedMessage,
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
      rebuild: z.boolean().optional(),
    }),
  ),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })).optional(),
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
      bytes: z.custom<Uint8Array>((value) => value instanceof Uint8Array).optional(),
    }),
  }),
  /** The worker has an encode that an idle worker could do. */
  z.object({ type: z.literal("offer"), workId }),
  encodeMessage,
  encodedMessage,
  encodeFailedMessage,
  z.object({ type: z.literal("done"), taskId: z.string(), stale }),
  z.object({
    type: z.literal("failed"),
    taskId: z.string(),
    message: z.string(),
    fault: fault.optional(),
    stale,
  }),
]);

export type WorkerRequest = z.infer<typeof workerRequestSchema>;
/** What the main thread answers to a worker that offered an encode. */
export type LendingReply = Extract<WorkerRequest, { type: "lent" | "declined" | "encoded" | "encode-failed" }>;
export type WorkerResponse = z.infer<typeof workerResponseSchema>;
