import { z } from "../lib/zod";

/** A warning or a failure of one image at one node. */
export const RunIssueSchema = z
  .object({
    nodeId: z.string(),
    /** The index of the image among the `files` parts; absent after combining nodes. */
    source: z.number().int().nonnegative().optional(),
    name: z.string().optional(),
    code: z.string(),
    message: z.string(),
  })
  .strict()
  .openapi("RunIssue");

export const RunOutputSchema = z
  .object({
    path: z.string().min(1),
    format: z.string().min(1),
    bytes: z.number().int().nonnegative(),
  })
  .strict()
  .openapi("RunOutput");

/**
 * The `report.json` inside the zip a run answers with. Images that fail at a node do not fail the
 * run; they are listed under `failures`, and the zip holds whatever was delivered.
 */
export const RunReportSchema = z
  .object({
    status: z.literal("complete"),
    elapsedMs: z.number().nonnegative(),
    files: z.number().int().nonnegative(),
    outputs: z.array(RunOutputSchema),
    warnings: z.array(RunIssueSchema),
    failures: z.array(RunIssueSchema),
  })
  .strict()
  .openapi("RunReport");

export type RunIssue = z.infer<typeof RunIssueSchema>;
export type RunReport = z.infer<typeof RunReportSchema>;
