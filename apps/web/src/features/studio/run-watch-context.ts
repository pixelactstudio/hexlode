/**
 * The run watch the Studio canvas reads, and hooks for one connection or node of it. Each hook
 * re-renders only when its own connection or node changes.
 */
import { createContext, useContext, useSyncExternalStore } from "react";

import type { ConnectionFlow, NodeActivity, RunWatch } from "#/features/studio/run-watch";

export const RunWatchContext = createContext<RunWatch | null>(null);

const QUIET: ConnectionFlow = { active: false, rate: 0, items: 0 };
const IDLE: NodeActivity = {
  running: false,
  progress: 0,
  done: 0,
  skipped: 0,
  failed: 0,
  share: null,
};
const noSubscription = () => () => {};

export function useConnectionFlow(id: string) {
  const watch = useContext(RunWatchContext);
  const read = () => watch?.connection(id) ?? QUIET;
  return useSyncExternalStore(watch?.subscribe ?? noSubscription, read, read);
}

export function useNodeActivity(id: string) {
  const watch = useContext(RunWatchContext);
  const read = () => watch?.node(id) ?? IDLE;
  return useSyncExternalStore(watch?.subscribe ?? noSubscription, read, read);
}
