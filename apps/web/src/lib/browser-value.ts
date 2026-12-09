import { useSyncExternalStore } from "react";

/** The values read here never change while the page is open, so there is nothing to listen to. */
function noSubscription() {
  return () => {};
}

/**
 * A value only the browser knows and that stays the same while the page is open, such as whether
 * it supports a feature. The server and hydration render `onServer`; the browser's answer follows.
 * `read` must return the same value on every call.
 */
export function useBrowserValue<T>(read: () => T, onServer: T) {
  return useSyncExternalStore(noSubscription, read, () => onServer);
}

function always() {
  return true;
}

/** False on the server and while hydrating, true once the page runs in the browser. */
export function useHydrated() {
  return useBrowserValue(always, false);
}
