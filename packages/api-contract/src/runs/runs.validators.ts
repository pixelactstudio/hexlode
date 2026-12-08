import { z } from "../lib/zod";

import { PIPELINE_FILE_MAX_BYTES } from "../constants";
import { RUN_MAX_FILES } from "./runs.constants";

const fileSchema = z
  .custom<File>((value) => value instanceof File, { message: "Expected a file" })
  .openapi({ type: "string", format: "binary" });

/**
 * The body of `POST /v1/runs`: one `pipeline` part and one `files` part per image. A single image
 * arrives as one file, several as a list; the API treats both as a list.
 */
export const RunFormSchema = z
  .object({
    pipeline: z.union([fileSchema, z.string().min(2).max(PIPELINE_FILE_MAX_BYTES)]).openapi({
      description: "The `.hexlode` pipeline file, as a file part or as text.",
    }),
    files: z.union([fileSchema, z.array(fileSchema).min(1).max(RUN_MAX_FILES)]).openapi({
      description: `The images to run, one \`files\` part each, at most ${RUN_MAX_FILES}.`,
    }),
  })
  .strict()
  .openapi("RunForm");

export type RunForm = z.infer<typeof RunFormSchema>;
