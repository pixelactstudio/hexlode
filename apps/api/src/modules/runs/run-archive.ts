import { makeZip } from "client-zip";

import { RUN_OUTPUTS_FOLDER, RUN_REPORT_FILE_NAME } from "@hexlode/api-contract/runs/runs.constants";
import type { RunIssue, RunReport } from "@hexlode/api-contract/runs/runs.responses";
import { RunReportSchema } from "@hexlode/api-contract/runs/runs.responses";

import type { NativeIssue, NativeRunResult } from "./native-engine";

function publicIssue(issue: NativeIssue): RunIssue {
  return {
    nodeId: issue.nodeId,
    ...(issue.source === null || issue.source === undefined ? {} : { source: issue.source }),
    ...(issue.name === null || issue.name === undefined ? {} : { name: issue.name }),
    code: issue.code,
    message: issue.message,
  };
}

/** The `report.json` of a complete run, parsed through its public schema. */
export function runReportOf(result: NativeRunResult, fileCount: number): RunReport {
  return RunReportSchema.parse({
    status: result.status,
    elapsedMs: result.elapsedMs,
    files: fileCount,
    outputs: result.outputs.map((output) => ({
      path: output.path,
      format: output.format,
      bytes: output.bytes.byteLength,
    })),
    warnings: result.warnings.map(publicIssue),
    failures: result.failures.map(publicIssue),
  });
}

/**
 * Streams a zip of the delivered files, each under `outputs/`, followed by `report.json`. Images are
 * already compressed, so entries are stored as they are rather than deflated again.
 */
export function runArchive(result: NativeRunResult, report: RunReport): ReadableStream<Uint8Array> {
  const lastModified = new Date();
  return makeZip([
    ...result.outputs.map((output) => ({
      name: `${RUN_OUTPUTS_FOLDER}/${output.path}`,
      input: output.bytes,
      lastModified,
    })),
    { name: RUN_REPORT_FILE_NAME, input: `${JSON.stringify(report, null, 2)}\n`, lastModified },
  ]);
}
