/**
 * Tells a bug or a broken environment apart from an expected failure such as a damaged file, so
 * that error reports hold what needs fixing. Expected failures are plain `Error`s.
 */
export interface Fault {
  name: string;
  message: string;
  stack?: string;
}

/** Errors that code and browsers raise on their own. `SyntaxError` is left out: it quotes its input. */
const FAULT_NAMES = new Set([
  "TypeError",
  "ReferenceError",
  "RangeError",
  "InternalError",
  // A WebAssembly trap or abort, as from a codec.
  "RuntimeError",
  // A codec that did not download or start.
  "CodecLoadError",
  // Storage and workers, as DOMException names.
  "DataCloneError",
  "InvalidStateError",
  "NoModificationAllowedError",
  "NotReadableError",
  "OperationError",
  "QuotaExceededError",
  "UnknownError",
]);

const MAX_MESSAGE = 300;
const MAX_STACK = 4000;

/**
 * A code for a failed item, to count failures by. Never its message, which can quote a file, and
 * only our own `code` values, since another error's can hold anything.
 */
export function failureCode(reason: unknown) {
  const { name, code } = (typeof reason === "object" && reason !== null ? reason : {}) as Record<string, unknown>;
  if (name === "ImageValidationError" && typeof code === "string") return code;
  if (typeof name !== "string" || name === "Error" || !/^[A-Za-z]{1,32}$/.test(name)) return "item_error";
  return name.replaceAll(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
}

export function faultOf(reason: unknown): Fault | undefined {
  if (typeof reason !== "object" || reason === null) return undefined;
  const { name, message, stack } = reason as Partial<Fault>;
  if (typeof name !== "string" || !FAULT_NAMES.has(name)) return undefined;
  return {
    name,
    message: String(message ?? "").slice(0, MAX_MESSAGE),
    ...(typeof stack === "string" ? { stack: stack.slice(0, MAX_STACK) } : {}),
  };
}
