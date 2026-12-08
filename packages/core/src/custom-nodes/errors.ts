/**
 * Why a host refused or stopped a custom node. The codes are shared with the native host, so the
 * API, the browser and the CLI report the same failure the same way.
 */

export const CUSTOM_NODE_ERROR_CODES = [
  "module_too_large",
  "invalid_module",
  "hash_mismatch",
  "has_imports",
  "missing_export",
  "bad_signature",
  "abi_version",
  "bad_manifest",
  "out_of_memory",
  "timeout",
  "trap",
  "bad_output",
  "guest_error",
] as const;

export type CustomNodeErrorCode = (typeof CUSTOM_NODE_ERROR_CODES)[number];

export class CustomNodeError extends Error {
  /** The message is for people; the code is for code. */
  readonly code: CustomNodeErrorCode;

  constructor(code: CustomNodeErrorCode, message: string) {
    super(message);
    this.name = "CustomNodeError";
    this.code = code;
  }
}

export function isCustomNodeErrorCode(value: unknown): value is CustomNodeErrorCode {
  return typeof value === "string" && (CUSTOM_NODE_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * What a failure inside a module's code becomes: a trap, or running out of memory. Stack overflow
 * and failed memory allocation are both range errors; only the second names memory.
 */
export function guestFailure(reason: unknown): CustomNodeError {
  if (reason instanceof CustomNodeError) return reason;
  if (reason instanceof RangeError && /memory/i.test(reason.message)) {
    return new CustomNodeError("out_of_memory", "The custom node ran out of memory.");
  }
  return new CustomNodeError("trap", "The custom node stopped with an error.");
}
