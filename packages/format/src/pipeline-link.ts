/**
 * Pipeline links: a pipeline file, compressed, after the `#` of a link to the shared pipeline tool
 * page. Browsers never send the part after `#` to a server, so the link is the only copy of the
 * pipeline. The part after `#` is `<link version>.<base64url of the deflated pipeline file>`. On its
 * own it is a pipeline code, which the SDK takes at any length up to the unpacked limit.
 */
import { base64UrlToBytes, bytesToBase64Url } from "./base64.ts";
import { NODE_CATALOGUE } from "./catalogue/index.ts";
import {
  MAX_PIPELINE_LINK_BYTES,
  MAX_PIPELINE_LINK_PAYLOAD,
  PIPELINE_LINK_PATH,
  PIPELINE_LINK_VERSION,
} from "./constants.ts";
import { importPipelineFile, pipelineFileData } from "./pipeline-file.ts";
import { PipelineFileError } from "./problems.ts";
import type { NamedPipeline, NodeCatalogue } from "./types.ts";

/** The pipeline is too large for a link, usually because of a watermark logo. */
export class PipelineLinkTooLong extends Error {
  constructor() {
    super("This pipeline is too large for a link. Export the pipeline file and send that instead.");
    this.name = "PipelineLinkTooLong";
  }
}

const DAMAGED = "This link is damaged or incomplete. Ask for it again.";

/** Runs bytes through a compression stream, stopping once the output passes `limit`. */
async function transform(
  bytes: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
  limit = Number.POSITIVE_INFINITY,
) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new PipelineFileError(DAMAGED, "link_damaged");
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.length;
  }
  return joined;
}

/**
 * A pipeline packed as text, with no link's length limit. Throws PipelineLinkTooLong only when it
 * is over the size that can be read back.
 */
export async function pipelineCode(named: NamedPipeline) {
  const bytes = new TextEncoder().encode(JSON.stringify(pipelineFileData(named)));
  if (bytes.length > MAX_PIPELINE_LINK_BYTES) throw new PipelineLinkTooLong();
  const packed = await transform(bytes, new CompressionStream("deflate-raw"));
  return `${PIPELINE_LINK_VERSION}.${bytesToBase64Url(packed)}`;
}

/** The part after `#` that carries a pipeline. Throws PipelineLinkTooLong when it would not fit. */
export async function pipelineLinkPayload(named: NamedPipeline) {
  const code = await pipelineCode(named);
  if (code.length > MAX_PIPELINE_LINK_PAYLOAD) throw new PipelineLinkTooLong();
  return code;
}

/** A link to this Hexlode (`origin`) that opens the pipeline as a pipeline tool page. */
export async function pipelineLinkUrl(origin: string, named: NamedPipeline) {
  return `${origin}${PIPELINE_LINK_PATH}#${await pipelineLinkPayload(named)}`;
}

/**
 * The text of the pipeline file in the part of a link after `#`, with or without the `#`. Throws a
 * PipelineFileError when nothing can be unpacked. The file itself is not checked.
 */
export async function pipelineLinkText(hash: string) {
  const fragment = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!fragment) throw new PipelineFileError("This link has no pipeline in it.", "link_empty");
  const dot = fragment.indexOf(".");
  const version = Number(fragment.slice(0, dot));
  if (dot < 1 || !Number.isInteger(version) || version < 1) throw new PipelineFileError(DAMAGED, "link_damaged");
  if (version > PIPELINE_LINK_VERSION) {
    throw new PipelineFileError("This link was made by a newer version of Hexlode.", "link_newer_version");
  }
  try {
    const packed = base64UrlToBytes(fragment.slice(dot + 1));
    const bytes = await transform(packed, new DecompressionStream("deflate-raw"), MAX_PIPELINE_LINK_BYTES);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new PipelineFileError(DAMAGED, "link_damaged");
  }
}

/**
 * Reads the pipeline from the part of a link after `#`, with or without the `#`. Throws a
 * PipelineFileError that says what is wrong, in words for the person who opened the link.
 */
export async function readPipelineLink(hash: string, catalogue: NodeCatalogue = NODE_CATALOGUE) {
  const text = await pipelineLinkText(hash);
  try {
    return importPipelineFile(text, catalogue) satisfies NamedPipeline;
  } catch (reason) {
    // A link that unpacks to something other than a pipeline file was cut or changed.
    if (reason instanceof PipelineFileError && (reason.code === "not_pipeline_file" || reason.code === "damaged")) {
      throw new PipelineFileError(DAMAGED, "link_damaged");
    }
    throw reason;
  }
}
