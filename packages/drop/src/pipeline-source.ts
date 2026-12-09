/**
 * Where the element's pipeline comes from: its `pipeline` attribute, holding a pipeline link or the
 * URL of a `.hexlode` file, or a `<script type="application/hexlode+json">` child holding the file.
 * Every pipeline is checked against the node catalogue before it runs.
 */
import {
  filesEntry,
  importPipelineFile,
  isCustomNodeType,
  type NamedPipeline,
  outputEntry,
  PipelineFileError,
  readPipelineLink,
} from "@hexlode/format";

import { MAX_PIPELINE_BYTES, PIPELINE_FETCH_TIMEOUT_MS } from "#/constants";
import { DropError } from "#/errors";
import { describeBytes } from "#/validators";

export type PipelineSource =
  | { kind: "attribute"; value: string; base: string }
  | { kind: "inline"; text: string }
  | { kind: "none" };

/** The part after `#` of a pipeline link: `<link version>.<payload>`. */
const LINK_FRAGMENT = /^#?\d+\.[\w-]+$/;
const FETCHABLE_PROTOCOLS = new Set(["https:", "http:"]);

const TOO_LARGE = `The pipeline is larger than ${describeBytes(MAX_PIPELINE_BYTES)}.`;

/** Reads a response body, refusing it once it passes the limit. */
async function readBounded(response: Response) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_PIPELINE_BYTES) {
    await response.body?.cancel();
    throw new DropError("pipeline_too_large", TOO_LARGE);
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PIPELINE_BYTES) {
      await reader.cancel();
      throw new DropError("pipeline_too_large", TOO_LARGE);
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(joined);
  } catch {
    throw new DropError("pipeline_invalid", "The pipeline file is not text.");
  }
}

/** Fetches a `.hexlode` file without cookies or other credentials. */
async function fetchPipelineFile(url: URL, signal: AbortSignal) {
  if (!FETCHABLE_PROTOCOLS.has(url.protocol)) {
    throw new DropError("pipeline_unavailable", "The pipeline must be an http or https URL or a pipeline link.");
  }
  const timeout = AbortSignal.timeout(PIPELINE_FETCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: "omit",
      mode: "cors",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      headers: { accept: "application/json" },
      signal: AbortSignal.any([signal, timeout]),
    });
  } catch {
    if (signal.aborted) throw new DropError("cancelled", "Loading the pipeline was cancelled.");
    throw new DropError("pipeline_unavailable", "The pipeline file could not be downloaded.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new DropError("pipeline_unavailable", `The pipeline file could not be downloaded (${response.status}).`);
  }
  return readBounded(response);
}

/** Refuses what this element cannot run, after the format has accepted the file. */
function checkRunnable({ pipeline, requires }: NamedPipeline) {
  if ((requires?.customNodes.length ?? 0) > 0 || pipeline.nodes.some((node) => isCustomNodeType(node.type))) {
    throw new DropError(
      "custom_nodes_unsupported",
      "This pipeline uses custom nodes, which <hexlode-drop> does not run yet.",
    );
  }
  if (pipeline.nodes.filter((node) => node.type === filesEntry.type).length !== 1) {
    throw new DropError("pipeline_invalid", "The pipeline needs one Files node.");
  }
  if (!pipeline.nodes.some((node) => node.type === outputEntry.type)) {
    throw new DropError("pipeline_invalid", "The pipeline needs an Output node.");
  }
}

function asDropError(reason: unknown) {
  if (reason instanceof DropError) return reason;
  if (reason instanceof PipelineFileError) return new DropError("pipeline_invalid", reason.message);
  return new DropError("pipeline_invalid", "The pipeline could not be read.");
}

async function readSource(source: PipelineSource, signal: AbortSignal) {
  switch (source.kind) {
    case "none":
      throw new DropError(
        "pipeline_missing",
        'Set a pipeline link or file URL in the pipeline attribute, or add a <script type="application/hexlode+json">.',
      );
    case "inline":
      if (new TextEncoder().encode(source.text).byteLength > MAX_PIPELINE_BYTES) {
        throw new DropError("pipeline_too_large", TOO_LARGE);
      }
      return importPipelineFile(source.text);
    case "attribute": {
      const value = source.value.trim();
      if (LINK_FRAGMENT.test(value)) return readPipelineLink(value);
      let url: URL;
      try {
        url = new URL(value, source.base);
      } catch {
        throw new DropError("pipeline_unavailable", "The pipeline attribute is not a URL or a pipeline link.");
      }
      if (LINK_FRAGMENT.test(url.hash)) return readPipelineLink(url.hash);
      return importPipelineFile(await fetchPipelineFile(url, signal));
    }
  }
}

/** The pipeline from its source, checked. Throws a DropError that says what is wrong. */
export async function loadPipeline(source: PipelineSource, signal: AbortSignal) {
  try {
    const named = await readSource(source, signal);
    checkRunnable(named);
    return named;
  } catch (reason) {
    throw asDropError(reason);
  }
}
