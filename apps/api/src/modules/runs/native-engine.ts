import { createRequire } from "node:module";

import { z } from "zod";

import type { Logger } from "../../lib/logger";
import { describeError } from "../../lib/logger";

/** A file as the binding takes it. */
interface NativeRunFile {
  name: string;
  bytes: Buffer;
}

/** A custom node module as the binding takes it: the SHA-256 the pipeline lists and the bytes. */
export interface NativeCustomNode {
  sha256: string;
  bytes: Buffer;
}

/** How one run uses the machine; the binding refuses anything but whole numbers within its ceilings. */
interface NativeRunOptions {
  jobs: number;
  memoryBytes: number;
  timeoutMs: number;
  maxPixels: number;
}

const nativeIssueSchema = z.object({
  nodeId: z.string(),
  source: z.number().int().nonnegative().nullish(),
  name: z.string().nullish(),
  code: z.string(),
  message: z.string(),
});

const nativeResultSchema = z.object({
  status: z.enum(["complete", "timed-out", "cancelled", "failed"]),
  elapsedMs: z.number().nonnegative(),
  outputs: z.array(
    z.object({
      path: z.string().min(1),
      bytes: z.instanceof(Uint8Array),
      format: z.string().min(1),
    }),
  ),
  warnings: z.array(nativeIssueSchema),
  failures: z.array(nativeIssueSchema),
});

export type NativeIssue = z.infer<typeof nativeIssueSchema>;
export type NativeRunResult = z.infer<typeof nativeResultSchema>;

/** The native engine as the runs module uses it. Tests pass their own. */
export interface NativeEngine {
  /** Node types the native engine runs. `custom` means it runs custom nodes whose modules it is given. */
  readonly nodeTypes: ReadonlySet<string>;
  /** Runs on the libuv thread pool; rejects with a `<code>: <message>` error when the binding refuses. */
  run: (
    pipelineJson: string,
    files: NativeRunFile[],
    options: NativeRunOptions,
    customNodes: NativeCustomNode[],
  ) => Promise<NativeRunResult>;
}

interface NativeAddon {
  runPipeline: (
    pipelineJson: string,
    files: NativeRunFile[],
    options: NativeRunOptions,
    customNodes?: NativeCustomNode[],
  ) => Promise<unknown>;
  nodes: () => unknown;
}

function isNativeAddon(value: unknown): value is NativeAddon {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.runPipeline === "function" && typeof candidate.nodes === "function";
}

/** Wraps the addon so every value it hands back is parsed before the API uses it. */
export function nativeEngineFromAddon(addon: NativeAddon): NativeEngine {
  const nodeTypes = new Set(z.array(z.string()).parse(addon.nodes()));
  return {
    nodeTypes,
    run: async (pipelineJson, files, options, customNodes) =>
      nativeResultSchema.parse(await addon.runPipeline(pipelineJson, files, options, customNodes)),
  };
}

const loaded = new Map<string, NativeEngine | null>();

/**
 * Loads the binding from `path` the first time a run needs it, and remembers the outcome for the life
 * of the process: a library that failed to load stays unavailable until the API restarts.
 */
export function loadNativeEngine(path: string | undefined, logger: Logger): NativeEngine | null {
  if (!path) return null;
  const known = loaded.get(path);
  if (known !== undefined) return known;
  let engine: NativeEngine | null = null;
  try {
    const addon: unknown = createRequire(import.meta.url)(path);
    if (isNativeAddon(addon)) engine = nativeEngineFromAddon(addon);
    else logger.warn("native_engine_unavailable", { reason: "unexpected_exports" });
  } catch (error) {
    logger.warn("native_engine_unavailable", describeError(error));
  }
  loaded.set(path, engine);
  return engine;
}

/** The codes the binding refuses a run with (`crates/hexlode-napi/src/boundary.rs`). */
const NATIVE_ERROR_CODES = [
  "invalid_options",
  "invalid_pipeline",
  "unsupported_nodes",
  "custom_node_missing",
  "invalid_custom_node",
  "invalid_custom_nodes",
  "no_files",
  "too_many_files",
  "file_too_large",
  "input_too_large",
  "invalid_file_name",
  "invalid_file",
  "image_too_large",
  "output_too_large",
  "internal",
] as const;

export type NativeErrorCode = (typeof NATIVE_ERROR_CODES)[number];

interface NativeRefusal {
  code: NativeErrorCode;
  message: string;
}

const NATIVE_MESSAGE = /^([a-z_]+): ([\s\S]+)$/;

/** Reads a binding refusal, whose message is `<code>: <message>`. Anything else answers null. */
export function nativeRefusalOf(error: unknown): NativeRefusal | null {
  if (!(error instanceof Error)) return null;
  const match = NATIVE_MESSAGE.exec(error.message);
  const code = NATIVE_ERROR_CODES.find((known) => known === match?.[1]);
  const message = match?.[2];
  return code && message ? { code, message } : null;
}
