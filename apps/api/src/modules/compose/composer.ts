import type { ComposedPipelineFile } from "@hexlode/api-contract/compose/compose.responses";
import type { NamedPipeline } from "@hexlode/format";

/** What a compose request asks for: the description, and the pipeline to change if there is one. */
interface ComposeRequest {
  prompt: string;
  current: NamedPipeline | null;
}

/** Counts and timings of one compose request, the only things its log line carries. */
export interface ComposeStats {
  attempts: number;
  invalidAnswers: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

interface ComposeResult {
  file: ComposedPipelineFile;
  summary: string;
  stats: ComposeStats;
}

/**
 * Why composing failed. `invalid` means no answer made a valid pipeline, `refused` that the model
 * declined the description, `unavailable` that the model could not be reached or did not answer in
 * time.
 */
export type ComposeFailure = "invalid" | "refused" | "unavailable";

export class ComposeError extends Error {
  readonly failure: ComposeFailure;
  readonly stats: ComposeStats;
  /** The HTTP status the model's API answered with, when it answered with an error. */
  readonly upstreamStatus: number | undefined;

  constructor(failure: ComposeFailure, stats: ComposeStats, upstreamStatus?: number) {
    super(`Composing failed: ${failure}`);
    this.name = "ComposeError";
    this.failure = failure;
    this.stats = stats;
    this.upstreamStatus = upstreamStatus;
  }
}

/** Turns a description into a valid pipeline file, or throws a `ComposeError`. */
export interface Composer {
  compose: (request: ComposeRequest, signal: AbortSignal) => Promise<ComposeResult>;
}

export function emptyStats(): ComposeStats {
  return { attempts: 0, invalidAnswers: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}
