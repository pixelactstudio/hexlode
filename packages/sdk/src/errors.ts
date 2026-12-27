import type { HexlodeErrorCode, HexlodeErrorDetail, PipelineProblem } from "#/types";

/** Why a run was refused or failed. The element also reports it through `hexlode-drop:error`. */
export class HexlodeError extends Error {
  readonly code: HexlodeErrorCode;
  /** With `pipeline_invalid`, everything that is wrong with the pipeline and where. */
  readonly problems: readonly PipelineProblem[];

  constructor(code: HexlodeErrorCode, message: string, problems: readonly PipelineProblem[] = []) {
    super(message);
    this.name = "HexlodeError";
    this.code = code;
    this.problems = problems;
  }

  get detail(): HexlodeErrorDetail {
    return { code: this.code, message: this.message };
  }
}

/** Any thrown value as a HexlodeError, keeping only a message meant for people. */
export function toHexlodeError(reason: unknown, code: HexlodeErrorCode, message: string) {
  return reason instanceof HexlodeError ? reason : new HexlodeError(code, message);
}
