/**
 * Browser storage that the user may have blocked. With cookies blocked, merely reading
 * `window.localStorage`, `sessionStorage` or `indexedDB` throws a SecurityError, so every read of
 * a browser storage goes through here.
 */

/** What `read` gives, or undefined where the browser blocks it or there is no window. */
export function unlessBlocked<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** Local storage, or undefined where it is blocked and during server rendering. */
export function localStore(): Storage | undefined {
  return unlessBlocked(() => window.localStorage);
}

/** This tab's session storage, or undefined where it is blocked and during server rendering. */
export function sessionStore(): Storage | undefined {
  return unlessBlocked(() => window.sessionStorage);
}
