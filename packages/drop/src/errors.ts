import type { DropErrorCode, DropErrorDetail } from "#/types";

/** A refusal or failure the element reports through `hexlode-drop:error`. */
export class DropError extends Error {
  readonly code: DropErrorCode;

  constructor(code: DropErrorCode, message: string) {
    super(message);
    this.name = "DropError";
    this.code = code;
  }

  get detail(): DropErrorDetail {
    return { code: this.code, message: this.message };
  }
}

/** Any thrown value as a DropError, keeping only a message meant for people. */
export function toDropError(reason: unknown, code: DropErrorCode, message: string) {
  return reason instanceof DropError ? reason : new DropError(code, message);
}
