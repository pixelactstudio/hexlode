/** Runs a pipeline on files from a site's own code, on the visitor's device, without the element. */
import { DEFAULT_ACCEPT, MAX_FILE_BYTES_LIMIT, MAX_FILES_LIMIT } from "#/constants";
import { HexlodeError } from "#/errors";
import { outputFiles } from "#/output-files";
import { loadPipeline, type PipelineSource, pipelineText } from "#/pipeline-source";
import type { PipelineFile } from "#/types";
import { checkFiles } from "#/validators";
import { WorkerClient } from "#/worker-client";

export interface RunPipelineOptions {
  /** Stops the run. The promise then rejects with the code `cancelled`. */
  signal?: AbortSignal;
  /** Called as each file finishes. */
  onProgress?: (done: number, total: number) => void;
}

function sourceOf(pipeline: string | PipelineFile): PipelineSource {
  const value = pipelineText(pipeline);
  if (!value.trim()) return { kind: "none" };
  return {
    kind: "attribute",
    value,
    base: typeof document === "undefined" ? globalThis.location.href : document.baseURI,
  };
}

/**
 * Runs `pipeline` on up to 100 images and resolves with the files its Output nodes wrote.
 * `pipeline` is the URL of a `.hexlode` file, such as `/web.hexlode`, the file itself as imported
 * data or text, a pipeline link or a pipeline code. Rejects with a HexlodeError, and writes nothing
 * when any file is refused.
 */
export async function runPipeline(
  files: Iterable<File> | ArrayLike<File>,
  pipeline: string | PipelineFile,
  { signal = new AbortController().signal, onProgress = () => undefined }: RunPipelineOptions = {},
): Promise<File[]> {
  const inputs = Array.from(files);
  checkFiles(inputs, { maxFiles: MAX_FILES_LIMIT, maxBytes: MAX_FILE_BYTES_LIMIT, accept: DEFAULT_ACCEPT });
  const { pipeline: checked } = await loadPipeline(sourceOf(pipeline), signal);
  if (signal.aborted) throw new HexlodeError("cancelled", "Processing was cancelled.");
  // shortcut: each call starts its own worker, keep one between calls when sites run many small batches.
  const client = new WorkerClient();
  const cancel = () => client.dispose();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return outputFiles(await client.run(checked, inputs, onProgress));
  } finally {
    signal.removeEventListener("abort", cancel);
    client.dispose();
  }
}
