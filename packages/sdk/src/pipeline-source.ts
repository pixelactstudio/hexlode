/**
 * Where a pipeline comes from: a pipeline link, a pipeline code, the URL or the text of a pipeline
 * file, or a `<script type="application/json">` child of the element holding the file. Every
 * pipeline is checked against the node catalogue before it runs, and what is wrong with it is
 * written to the console with its place in the file.
 */
import {
  checkPipelineFile,
  filesEntry,
  importPipelineFile,
  type NamedPipeline,
  outputEntry,
  PipelineFileError,
  pipelineLinkText,
} from "@hexlode/format";

import { MAX_PIPELINE_BYTES, PIPELINE_FETCH_TIMEOUT_MS } from "#/constants";
import { HexlodeError } from "#/errors";
import { logProblems } from "#/problems";
import type { PipelineCheck, PipelineFile, PipelineProblem } from "#/types";
import { describeBytes } from "#/validators";

export type PipelineSource =
  | { kind: "attribute"; value: string; base: string }
  | { kind: "inline"; text: string }
  | { kind: "none" };

/** A pipeline code, the part after `#` of a pipeline link: `<link version>.<payload>`. */
const LINK_FRAGMENT = /^#?\d+\.[\w-]+$/;
const FETCHABLE_PROTOCOLS = new Set(["https:", "http:"]);

/** A code is refused unread past this: the largest pipeline that unpacks to the limit, in base64. */
const MAX_CODE_LENGTH = Math.ceil(MAX_PIPELINE_BYTES * 1.5);

const TOO_LARGE = `The pipeline is larger than ${describeBytes(MAX_PIPELINE_BYTES)}.`;

/** A pipeline given as data, as the text of its file. Text is passed through. */
export function pipelineText(pipeline: string | PipelineFile) {
  if (typeof pipeline === "string") return pipeline;
  try {
    return JSON.stringify(pipeline) ?? "";
  } catch {
    throw new HexlodeError("pipeline_invalid", "The pipeline is not a pipeline file.");
  }
}

/** Reads a response body, refusing it once it passes the limit. */
async function readBounded(response: Response) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_PIPELINE_BYTES) {
    await response.body?.cancel();
    throw new HexlodeError("pipeline_too_large", TOO_LARGE);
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
      throw new HexlodeError("pipeline_too_large", TOO_LARGE);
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
    throw new HexlodeError("pipeline_invalid", "The pipeline file is not text.");
  }
}

/** Fetches a pipeline file without cookies or other credentials. */
async function fetchPipelineFile(url: URL, signal: AbortSignal) {
  if (!FETCHABLE_PROTOCOLS.has(url.protocol)) {
    throw new HexlodeError("pipeline_unavailable", "The pipeline must be an http or https URL or a pipeline link.");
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
    if (signal.aborted) throw new HexlodeError("cancelled", "Loading the pipeline was cancelled.");
    throw new HexlodeError("pipeline_unavailable", "The pipeline file could not be downloaded.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new HexlodeError("pipeline_unavailable", `The pipeline file could not be downloaded (${response.status}).`);
  }
  const text = await readBounded(response);
  // Many servers answer a wrong path with the site's own page, and say it was found.
  if (text.trimStart().startsWith("<")) {
    throw new HexlodeError("pipeline_unavailable", `There is a web page at ${url.pathname}, not a pipeline file.`);
  }
  return text;
}

/** Refuses what this element cannot run, after the format has accepted the file. */
function checkRunnable({ pipeline }: NamedPipeline) {
  if (pipeline.nodes.filter((node) => node.type === filesEntry.type).length !== 1) {
    throw new HexlodeError("pipeline_invalid", "The pipeline needs one Files node.");
  }
  if (!pipeline.nodes.some((node) => node.type === outputEntry.type)) {
    throw new HexlodeError("pipeline_invalid", "The pipeline needs an Output node.");
  }
}

function asHexlodeError(reason: unknown, problems: PipelineProblem[] = []) {
  if (reason instanceof HexlodeError) {
    return problems.length > 0 ? new HexlodeError(reason.code, reason.message, problems) : reason;
  }
  if (reason instanceof PipelineFileError) return new HexlodeError("pipeline_invalid", reason.message, problems);
  return new HexlodeError("pipeline_invalid", "The pipeline could not be read.");
}

function bounded(text: string) {
  if (new TextEncoder().encode(text).byteLength > MAX_PIPELINE_BYTES) {
    throw new HexlodeError("pipeline_too_large", TOO_LARGE);
  }
  return text;
}

async function readCode(code: string) {
  if (code.length > MAX_CODE_LENGTH) throw new HexlodeError("pipeline_too_large", TOO_LARGE);
  return pipelineLinkText(code);
}

/** The text of the pipeline file a source gives, not yet checked. */
async function readSource(source: PipelineSource, signal: AbortSignal) {
  switch (source.kind) {
    case "none":
      throw new HexlodeError(
        "pipeline_missing",
        'Set a pipeline link or file URL in the pipeline attribute, or add a <script type="application/json">.',
      );
    case "inline":
      return bounded(source.text);
    case "attribute": {
      const value = source.value.trim();
      if (value.startsWith("{")) return bounded(value);
      if (LINK_FRAGMENT.test(value)) return readCode(value);
      let url: URL;
      try {
        url = new URL(value, source.base);
      } catch {
        throw new HexlodeError("pipeline_unavailable", "The pipeline is not a URL or a pipeline link.");
      }
      if (LINK_FRAGMENT.test(url.hash)) return readCode(url.hash);
      return fetchPipelineFile(url, signal);
    }
  }
}

/** A pipeline given to a function, as the source an element would have. */
export function sourceOf(pipeline: string | PipelineFile): PipelineSource {
  const value = pipelineText(pipeline);
  if (!value.trim()) return { kind: "none" };
  // Outside a browser there is no page to complete an address with, so it must be a full one.
  const base = typeof document === "undefined" ? (globalThis.location?.href ?? "") : document.baseURI;
  return { kind: "attribute", value, base };
}

/**
 * The pipeline from its source, checked. Throws a HexlodeError that says what is wrong. A pipeline
 * that runs with settings it ignores or steps that do nothing still runs: a visitor should not lose
 * an upload to what a developer can read in the console.
 */
export async function loadPipeline(source: PipelineSource, signal: AbortSignal) {
  let problems: PipelineProblem[] = [];
  try {
    const text = await readSource(source, signal);
    ({ problems } = checkPipelineFile(text));
    const named = importPipelineFile(text);
    checkRunnable(named);
    if (problems.length > 0) logProblems("This pipeline runs, but not as its file says.", problems);
    return named;
  } catch (reason) {
    const error = asHexlodeError(reason, problems);
    if (error.code !== "cancelled") logProblems(`This pipeline cannot run. ${error.message}`, problems);
    throw error;
  }
}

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
