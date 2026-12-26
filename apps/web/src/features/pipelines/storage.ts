/**
 * Saved pipelines in browser storage. Nothing is written until the user clicks Save.
 *
 * Every read goes back to storage, so a save in one tab never drops a pipeline another tab saved,
 * and a list that cannot be read is left as it is rather than written over.
 */
import { SAVED_PIPELINES_KEY } from "#/features/pipelines/constants";
import type { NamedPipeline } from "@hexlode/format";
import type { SavedPipeline } from "#/features/pipelines/types";
import { savedPipelinesSchema } from "#/features/pipelines/validators";
import { createId } from "@hexlode/core/engine";
import { localStore } from "#/lib/browser-storage";

export interface KeyValueStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

/** The browser has no room left in local storage for the saved pipelines. */
export class PipelineStorageFull extends Error {
  constructor() {
    super("This browser has no room left to save it. Download a .hexlode file instead.");
    this.name = "PipelineStorageFull";
  }
}

/** The user has blocked this site's storage, so there is nowhere to save. */
export class PipelineStorageBlocked extends Error {
  constructor() {
    super("This browser blocks storage, so nothing can be saved here. Download a .hexlode file instead.");
    this.name = "PipelineStorageBlocked";
  }
}

/** The saved pipelines in storage cannot be read, so nothing is written over them. */
export class PipelineStorageDamaged extends Error {
  constructor() {
    super(
      "The pipelines saved in this browser cannot be read, so nothing was changed. Download a .hexlode file instead.",
    );
    this.name = "PipelineStorageDamaged";
  }
}

/** Calls `onChange` when another tab changes the saved pipelines. */
export type WatchStorage = (onChange: () => void) => void;

interface Loaded {
  pipelines: SavedPipeline[];
  damaged: boolean;
}

const EMPTY: Loaded = { pipelines: [], damaged: false };
const UNREADABLE: Loaded = { pipelines: [], damaged: true };

function parse(raw: string): Loaded {
  try {
    const parsed = savedPipelinesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? { pipelines: parsed.data, damaged: false } : UNREADABLE;
  } catch {
    return UNREADABLE;
  }
}

export function createPipelineStore(
  storage: KeyValueStorage | undefined,
  now = () => Date.now(),
  watch?: WatchStorage,
) {
  const listeners = new Set<() => void>();
  let cachedRaw: string | null = null;
  let cached: Loaded = EMPTY;

  const load = (): Loaded => {
    let raw: string | null;
    try {
      raw = storage?.getItem(SAVED_PIPELINES_KEY) ?? null;
    } catch {
      return UNREADABLE;
    }
    // The same text gives the same list, which `useSyncExternalStore` needs.
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cached = raw === null ? EMPTY : parse(raw);
    }
    return cached;
  };

  const read = (): SavedPipeline[] => load().pipelines;

  /** The current list to change, or an error when writing would lose what storage holds. */
  const readForWrite = (): SavedPipeline[] => {
    const current = load();
    if (current.damaged) throw new PipelineStorageDamaged();
    return current.pipelines;
  };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const write = (pipelines: SavedPipeline[]) => {
    if (!storage) throw new PipelineStorageBlocked();
    try {
      storage.setItem(SAVED_PIPELINES_KEY, JSON.stringify(pipelines));
    } catch {
      // Pipelines can hold a watermark logo, so storage can fill up.
      throw new PipelineStorageFull();
    }
    notify();
  };

  watch?.(notify);

  return {
    list: read,
    get: (id: string) => read().find((pipeline) => pipeline.id === id),
    save(pipeline: NamedPipeline & { id?: string }): SavedPipeline {
      const current = readForWrite();
      const existing = pipeline.id ? current.find((saved) => saved.id === pipeline.id) : undefined;
      const saved: SavedPipeline = {
        id: existing?.id ?? createId(),
        name: pipeline.name,
        pipeline: pipeline.pipeline,
        // What the .hexlode file carries besides the pipeline, kept for the next export.
        ...(pipeline.tool ? { tool: pipeline.tool } : {}),
        createdAt: existing?.createdAt ?? now(),
        updatedAt: now(),
        ...(existing?.runs ? { runs: existing.runs } : {}),
      };
      write(existing ? current.map((item) => (item.id === saved.id ? saved : item)) : [...current, saved]);
      return saved;
    },
    /** Counts one more run of a saved pipeline and returns the new count, or undefined. */
    recordRun(id: string): number | undefined {
      const current = load();
      if (current.damaged) return undefined;
      const existing = current.pipelines.find((saved) => saved.id === id);
      if (!existing) return undefined;
      const runs = (existing.runs ?? 0) + 1;
      try {
        write(current.pipelines.map((item) => (item.id === id ? { ...item, runs } : item)));
      } catch {
        // A full storage must never stop a run; the count is only for analytics.
      }
      return runs;
    },
    remove(id: string) {
      write(readForWrite().filter((pipeline) => pipeline.id !== id));
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type PipelineStore = ReturnType<typeof createPipelineStore>;

let browserStore: PipelineStore | undefined;

/** The store for this browser. Empty during server rendering. */
export function pipelineStore() {
  if (typeof window === "undefined") return createPipelineStore(undefined);
  browserStore ??= createPipelineStore(localStore(), undefined, (onChange) => {
    window.addEventListener("storage", (event) => {
      if (event.key === SAVED_PIPELINES_KEY || event.key === null) onChange();
    });
  });
  return browserStore;
}
