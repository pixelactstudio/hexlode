/** A request to the API that has not finished after this long is cancelled. */
export const API_TIMEOUT_MS = 15_000;

/**
 * Composing a pipeline waits for the model: the API gives up after two and a half minutes, so the
 * client waits a little longer to read its answer.
 */
export const COMPOSE_TIMEOUT_MS = 165_000;

/**
 * Pages rendered on the server ask the API with a shorter limit, so a slow API delays the first
 * paint by this much at most. The browser asks again after it loads.
 */
export const API_SERVER_RENDER_TIMEOUT_MS = 3_000;

/** The longest response body the client reads. The largest, a Hub pipeline, stays far below it. */
export const API_MAX_RESPONSE_CHARACTERS = 2_000_000;

/** Codes the client gives failures that never got an answer from the API. */
export const CLIENT_ERROR_CODES = {
  network: "NETWORK_ERROR",
  timeout: "TIMEOUT",
  aborted: "ABORTED",
  invalidResponse: "INVALID_RESPONSE",
  invalidRequest: "INVALID_REQUEST",
} as const;

/**
 * An error message from the API is shown to people only when it is a plain sentence of at most
 * this many characters; anything longer, or with markup in it, is replaced by one of the app's own.
 */
export const API_ERROR_MESSAGE_MAX_LENGTH = 300;

/** Better Auth's session route, under the auth base path. */
export const SESSION_PATH = "/get-session";
