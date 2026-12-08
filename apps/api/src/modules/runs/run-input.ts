import { PIPELINE_FILE_MAX_BYTES } from "@hexlode/api-contract/constants";
import {
  RUN_FILE_MAX_BYTES,
  RUN_FILE_NAME_MAX_BYTES,
  RUN_TOTAL_MAX_BYTES,
} from "@hexlode/api-contract/runs/runs.constants";
import { CUSTOM_NODE_TYPE_PREFIX, importPipelineFile, PipelineFileError } from "@hexlode/format";

import { AppError, BadRequestError } from "../../lib/errors";

const encoder = new TextEncoder();

function hasControlCharacter(name: string) {
  for (let index = 0; index < name.length; index += 1) {
    const code = name.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Whether an image's name is a safe relative path: at most 255 bytes, no control characters or
 * backslashes, not absolute, and no empty, `.` or `..` folder. The binding checks the same again.
 */
export function isSafeFileName(name: string) {
  return (
    name.length > 0 &&
    encoder.encode(name).byteLength <= RUN_FILE_NAME_MAX_BYTES &&
    !hasControlCharacter(name) &&
    !name.includes("\\") &&
    name.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..")
  );
}

/** Checks each image's name and size, and their total, before any bytes are read. */
export function checkRunFiles(files: readonly File[]) {
  let total = 0;
  files.forEach((file, index) => {
    if (!isSafeFileName(file.name)) {
      throw new BadRequestError(
        `File ${index} needs a name of at most ${RUN_FILE_NAME_MAX_BYTES} bytes without folders such as "..", backslashes or control characters`,
        "INVALID_FILE_NAME",
      );
    }
    if (file.size > RUN_FILE_MAX_BYTES) {
      throw new AppError(413, "FILE_TOO_LARGE", `Each image is at most ${RUN_FILE_MAX_BYTES} bytes`);
    }
    total += file.size;
  });
  if (total > RUN_TOTAL_MAX_BYTES) {
    throw new AppError(413, "INPUT_TOO_LARGE", `The images of a run add up to at most ${RUN_TOTAL_MAX_BYTES} bytes`);
  }
}

/** The pipeline part as text, refused before it is read when it is larger than a pipeline file may be. */
export async function readPipelineText(pipeline: File | string) {
  const size = typeof pipeline === "string" ? encoder.encode(pipeline).byteLength : pipeline.size;
  if (size > PIPELINE_FILE_MAX_BYTES) {
    throw new AppError(413, "PIPELINE_TOO_LARGE", `A pipeline file is at most ${PIPELINE_FILE_MAX_BYTES} bytes`);
  }
  return typeof pipeline === "string" ? pipeline : await pipeline.text();
}

/** A custom node a pipeline uses: the id its `requires` gives it and its module's SHA-256. */
export interface RunCustomNode {
  id: string;
  sha256: string;
}

/** What a run needs to know about its pipeline before it starts. */
export interface RunPipeline {
  /** Node types, each once, in node order. Every custom node counts as `custom`. */
  nodeTypes: string[];
  /** The custom nodes the pipeline uses, each once, in node order. */
  customNodes: RunCustomNode[];
}

/**
 * Reads the pipeline with the format package, the parser the app and the CLI share, and returns its
 * node types and the custom nodes whose modules the run needs.
 */
export function readRunPipeline(text: string): RunPipeline {
  try {
    const named = importPipelineFile(text);
    const types = named.pipeline.nodes.map((node) => node.type);
    const hashes = new Set(
      types
        .filter((type) => type.startsWith(CUSTOM_NODE_TYPE_PREFIX))
        .map((type) => type.slice(CUSTOM_NODE_TYPE_PREFIX.length)),
    );
    const listed = new Map((named.requires?.customNodes ?? []).map((node) => [node.sha256, node.id]));
    return {
      nodeTypes: [...new Set(types.map((type) => (type.startsWith(CUSTOM_NODE_TYPE_PREFIX) ? "custom" : type)))],
      // The format refuses a pipeline whose custom nodes are not all listed in `requires`.
      customNodes: [...hashes].map((sha256) => ({ id: listed.get(sha256) ?? sha256, sha256 })),
    };
  } catch (error) {
    if (error instanceof PipelineFileError) {
      throw new AppError(400, "INVALID_PIPELINE", error.message, { reason: error.code });
    }
    throw error;
  }
}
