/** Checks a pipeline without running it. Apart, so the package's types need none of the format's. */
import { checkPipelineFile, PipelineFileError } from "@hexlode/format";

import { asHexlodeError, readSource, sourceOf } from "#/pipeline-source";
import type { PipelineCheck, PipelineFile } from "#/types";

/**
 * Checks a pipeline without running it, and lists all that is wrong with it. Takes a pipeline in
 * every form `runPipeline` does, in a browser or in Node.js, such as in a test. Never rejects.
 */
export async function checkPipeline(pipeline: string | PipelineFile): Promise<PipelineCheck> {
  try {
    return checkPipelineFile(await readSource(sourceOf(pipeline), new AbortController().signal));
  } catch (reason) {
    const { code, message } = reason instanceof PipelineFileError ? reason : asHexlodeError(reason);
    return { ok: false, problems: [{ level: "error", code, message, path: "" }] };
  }
}
