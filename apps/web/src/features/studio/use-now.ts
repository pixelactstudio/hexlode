import { useSyncExternalStore } from "react";

import { CLOCK_TICK_MS } from "#/features/studio/constants";

let now = Date.now();

function subscribe(notify: () => void) {
  now = Date.now();
  const timer = setInterval(() => {
    now = Date.now();
    notify();
  }, CLOCK_TICK_MS);
  return () => clearInterval(timer);
}

function readNow() {
  return now;
}

/** The current time, for showing ages: read when the component starts listening, then every tick. */
export function useNow() {
  return useSyncExternalStore(subscribe, readNow, readNow);
}
