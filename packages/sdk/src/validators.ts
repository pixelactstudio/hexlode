/**
 * Checks at the package's boundaries: the element's attributes, the files a page gives, and the
 * messages between the page and the engine worker. Both sides of the worker validate what they receive.
 */
import { z } from "zod";

import { type Pipeline, pipelineSchema } from "@hexlode/format";

import {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_FILES,
  ERROR_CODES,
  MAX_FILE_BYTES_LIMIT,
  MAX_FILES_LIMIT,
  MAX_OUTPUT_FILES,
  MAX_TOTAL_BYTES,
} from "#/constants";
import { HexlodeError } from "#/errors";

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

/** Refuses files a run may not take, before anything is processed. */
export function checkFiles(
  files: readonly File[],
  { maxFiles, maxBytes, accept }: { maxFiles: number; maxBytes: number; accept: string },
) {
  if (files.length === 0) throw new HexlodeError("no_files", "Choose at least one image.");
  if (files.length > maxFiles) {
    throw new HexlodeError(
      "too_many_files",
      maxFiles === 1 ? "Choose one image." : `Choose up to ${maxFiles} images at a time.`,
    );
  }
  let total = 0;
  for (const file of files) {
    if (!matchesAccept(file, accept)) {
      throw new HexlodeError("file_type", `${file.name}: This type of file is not accepted here.`);
    }
    if (file.size > maxBytes) {
      throw new HexlodeError("file_too_large", `${file.name}: Choose an image up to ${describeBytes(maxBytes)}.`);
    }
    total += file.size;
  }
  if (total > MAX_TOTAL_BYTES) {
    throw new HexlodeError(
      "total_too_large",
      `Choose images that add up to ${describeBytes(MAX_TOTAL_BYTES)} at most.`,
    );
  }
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
    code: z.enum(ERROR_CODES),
    message: z.string().max(500),
    /** Set once a codec failed to load in the worker, which keeps that failure: it needs replacing. */
    stale: z.boolean().optional(),
  }),
]);

export type WorkerResponse = z.infer<typeof workerResponseSchema>;
