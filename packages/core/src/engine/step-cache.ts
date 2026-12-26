import type { ItemMeta, NodeWarning } from "./types.ts";

export interface StepCacheOutput {
  port: string;
  key: string;
  meta: ItemMeta;
  /** The output reuses the input payload unchanged (Rename, Inspect), so nothing is stored. */
  reusesInput: boolean;
  /** A combining node passed its input at this index on; it loads from the waiting items. */
  input?: number;
  /**
   * The payload was quicker to make again than to store, so nothing is stored. A hit that needs it
   * runs the node again.
   */
  rebuild?: boolean;
}

export interface StepCacheEntry {
  nodeType: string;
  outputs: StepCacheOutput[];
  /** What the node warned about, which a hit reports again: the result is still affected. */
  warnings?: NodeWarning[];
}

/**
 * A node's stored results, keyed by entry key. Payloads load separately so a hit that nothing
 * downstream needs costs no reads.
 */
export interface StepCache {
  lookup: (key: string) => Promise<StepCacheEntry | undefined>;
  /** Returns undefined when the payload was deleted since the lookup. */
  load: (key: string, index: number) => Promise<unknown | undefined>;
  store: (key: string, entry: StepCacheEntry, payloads: (unknown | undefined)[]) => Promise<void>;
  /**
   * Whether raw pixels of `bytes` bytes are worth storing when making them again takes `rebuildMs`.
   * A cache without it stores every payload.
   */
  keeps?: (bytes: number, rebuildMs: number) => boolean;
}
