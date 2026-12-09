/**
 * Parsing at the element's boundaries: its attributes, and the messages between the page and the
 * engine worker. Both sides of the worker validate what they receive.
 */
import { z } from "zod";

import { type Pipeline, pipelineSchema } from "@hexlode/format";

import {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_FILES,
  DROP_ERROR_CODES,
  MAX_FILE_BYTES_LIMIT,
  MAX_FILES_LIMIT,
  MAX_OUTPUT_FILES,
} from "#/constants";

const BYTE_UNITS: Record<string, number> = { b: 1, kb: 1024, mb: 1024 * 1024 };
const BYTE_SIZE = /^(\d+(?:\.\d+)?)\s*(b|kb|mb)?$/i;
const WHOLE_NUMBER = /^\d+$/;

/** `max-files`: 1 without `multiple`; otherwise a whole number up to the limit, or the default. */
export function parseMaxFiles(value: string | null, multiple: boolean) {
  if (!multiple) return 1;
  const text = value?.trim() ?? "";
  if (!WHOLE_NUMBER.test(text)) return DEFAULT_MAX_FILES;
  const count = Number(text);
  return count >= 1 ? Math.min(count, MAX_FILES_LIMIT) : DEFAULT_MAX_FILES;
}

/** `max-file-size`: bytes, or a number with `KB` or `MB` (1024 based), up to the limit. */
export function parseByteSize(value: string | null) {
  const match = BYTE_SIZE.exec(value?.trim() ?? "");
  if (!match) return DEFAULT_MAX_FILE_BYTES;
  const unit = BYTE_UNITS[(match[2] ?? "b").toLowerCase()] ?? 1;
  const bytes = Math.floor(Number(match[1]) * unit);
  return bytes >= 1 ? Math.min(bytes, MAX_FILE_BYTES_LIMIT) : DEFAULT_MAX_FILE_BYTES;
}

/** Whether a file matches an `accept` list, the way a file input reads one. */
export function matchesAccept(file: { name: string; type: string }, accept: string) {
  const tokens = accept
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith(".")) return name.endsWith(token);
    if (token.endsWith("/*")) return type.startsWith(token.slice(0, -1));
    return type === token;
  });
}

/** Sizes in words, for messages. */
export function describeBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
  if (bytes >= 1024) return `${Math.round((bytes / 1024) * 10) / 10} KB`;
  return `${bytes} bytes`;
}

const requestId = z.number().int().nonnegative();

/** Page to worker: run the pipeline on these files. */
export interface WorkerRequest {
  type: "process";
  id: number;
  pipeline: Pipeline;
  files: File[];
}

export const workerRequestSchema = z.object({
  type: z.literal("process"),
  id: requestId,
  pipeline: pipelineSchema,
  files: z
    .array(z.custom<File>((value) => value instanceof File))
    .min(1)
    .max(MAX_FILES_LIMIT),
});

const writtenFileSchema = z.object({
  name: z.string().min(1).max(1024),
  type: z.string().min(1).max(255),
  bytes: z.custom<ArrayBuffer>((value) => value instanceof ArrayBuffer),
  /** Index of the dropped file it came from. */
  source: z.number().int().nonnegative().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});

export type WrittenFile = z.infer<typeof writtenFileSchema>;

export const workerResponseSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({
    type: z.literal("progress"),
    id: requestId,
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal("done"), id: requestId, files: z.array(writtenFileSchema).max(MAX_OUTPUT_FILES) }),
  z.object({
    type: z.literal("failed"),
    id: requestId,
    code: z.enum(DROP_ERROR_CODES),
    message: z.string().max(500),
  }),
]);

export type WorkerResponse = z.infer<typeof workerResponseSchema>;
