import { z } from "zod";

import { MAX_SEEN_FILES } from "#/features/autopilot/constants";

/** A folder handle as IndexedDB gives it back. */
const directoryHandle = z.custom<FileSystemDirectoryHandle>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "directory" &&
    "name" in value &&
    typeof value.name === "string",
);

export const ruleSchema = z.object({
  id: z.string().min(1).max(100),
  pipelineId: z.string().min(1).max(100),
  source: directoryHandle,
  output: directoryHandle,
  paused: z.boolean(),
  createdAt: z.number().int().nonnegative(),
});

export const seenFileSchema = z.object({
  name: z.string().min(1).max(1000),
  size: z.number().int().nonnegative(),
  lastModified: z.number(),
});

export const seenRecordSchema = z.object({
  ruleId: z.string().min(1).max(100),
  files: z.array(seenFileSchema).max(MAX_SEEN_FILES),
});
