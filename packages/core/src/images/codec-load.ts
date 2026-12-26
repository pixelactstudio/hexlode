/**
 * A codec that did not download or start is a problem of the connection or the deployment, not of
 * the image. jSquash and the browser keep such a failure for as long as the worker lives, so whoever
 * runs codecs in a worker asks `codecLoadFailed` and starts a new one.
 */

/** What browsers and the codecs' loaders say when a module or WebAssembly file does not arrive or start. */
const LOAD_FAILURE =
  /fetch|dynamically imported module|module script|NetworkError|Load failed|magic word|HTTP status|WebAssembly\.(?:instantiate|compile)/i;

let failed = false;

/** Whether a codec has failed to load here. */
export function codecLoadFailed() {
  return failed;
}

export class CodecLoadError extends Error {
  constructor(cause: unknown) {
    super("The image converter could not be loaded. Check your connection and try again.");
    this.name = "CodecLoadError";
    this.stack = `${this.stack}\nCaused by: ${String(cause)}`;
    failed = true;
  }
}

export function isLoadFailure(reason: unknown) {
  if (!(reason instanceof Error)) return false;
  return reason.name === "CompileError" || reason.name === "LinkError" || LOAD_FAILURE.test(reason.message);
}

/** The work of a codec, with a failure to load it told apart from the codec's own. */
export async function loading<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (reason) {
    throw isLoadFailure(reason) ? new CodecLoadError(reason) : reason;
  }
}
