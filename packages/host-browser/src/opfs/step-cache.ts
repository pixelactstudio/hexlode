import { REBUILD_MS_PER_STORED_BYTE, SMALL_RESULT_BYTES } from "#/constants";
import {
  directoryAt,
  listNames,
  readFile,
  recordReader,
  removeEntry,
  UNFINISHED_SUFFIX,
  writeFile,
} from "#/opfs/files";
import { decodeBlob, decodeHeader, encodeRecord, isComplete, recordBytes } from "#/opfs/record-file";
import type { StepCache, StepCacheEntry } from "@hexlode/core/engine";

export const STEP_CACHE_PATH = ["step-cache"];
const INDEX_FILE = "index.json";
/**
 * The most of the browser's storage quota the cache may fill. The rest is for run files. Firefox
 * gives a site 10% of the disk, which can be less than the budget.
 */
const MAX_QUOTA_SHARE = 0.5;

export interface StepCacheReport {
  used: (key: string) => void;
  stored: (key: string, bytes: number, entry: StepCacheEntry) => void;
}

function isWorthStoring(bytes: number, rebuildMs: number) {
  return bytes <= SMALL_RESULT_BYTES || rebuildMs > bytes * REBUILD_MS_PER_STORED_BYTE;
}

/**
 * Reads and writes step cache files. Used inside workers; the index on the main thread decides
 * what to delete.
 */
export function createOpfsStepCache(root: FileSystemDirectoryHandle, report: StepCacheReport): StepCache {
  const directory = directoryAt(root, STEP_CACHE_PATH);
  return {
    keeps: isWorthStoring,
    async lookup(key) {
      try {
        const read = recordReader((await directory) as FileSystemDirectoryHandle, key);
        const record = await decodeHeader<StepCacheEntry>(read);
        if (!record || !(await isComplete(record, read))) return undefined;
        report.used(key);
        return record.header;
      } catch {
        return undefined;
      }
    },
    async load(key, index) {
      try {
        const read = recordReader((await directory) as FileSystemDirectoryHandle, key);
        const record = await decodeHeader<StepCacheEntry>(read);
        return record ? await decodeBlob(record, index, read) : undefined;
      } catch {
        return undefined;
      }
    },
    async store(key, entry, payloads) {
      const { parts } = encodeRecord(entry, payloads);
      try {
        const bytes = await writeFile((await directory) as FileSystemDirectoryHandle, `${key}.bin`, parts);
        report.stored(key, bytes, entry);
      } catch {
        // Another worker holds the file, or storage is full. The run continues without caching.
      }
    },
  };
}

interface IndexRecord {
  bytes: number;
  used: number;
  entry: StepCacheEntry;
}

/**
 * The step cache's bookkeeping on the main thread: sizes, last use and the 5 GB budget. Deletes
 * the least recently used results when they exceed the budget or their share of the quota.
 */
export async function createStepCacheIndex(root: FileSystemDirectoryHandle, budgetBytes: number) {
  const directory = (await directoryAt(root, STEP_CACHE_PATH)) as FileSystemDirectoryHandle;
  const records = new Map<string, IndexRecord>();
  let budget = budgetBytes;
  let used = 0;
  let clock = 0;
  const { quota = Number.POSITIVE_INFINITY } = await navigator.storage.estimate();
  const ceiling = quota * MAX_QUOTA_SHARE;

  try {
    const saved = await readFile(directory, INDEX_FILE);
    if (saved) {
      const parsed = JSON.parse(new TextDecoder().decode(saved)) as [string, IndexRecord][];
      for (const [key, record] of parsed.toSorted((a, b) => a[1].used - b[1].used)) {
        records.set(key, record);
        clock = Math.max(clock, record.used);
      }
    }
  } catch {
    records.clear();
  }

  // Files the saved index does not list were written after it was last saved, by a tab that
  // closed or crashed. Complete ones count as the oldest results; cut-off ones are deleted.
  const found = new Map<string, IndexRecord>();
  const onDisk = new Set<string>();
  for (const name of await listNames(directory)) {
    if (name === INDEX_FILE) continue;
    if (name.endsWith(UNFINISHED_SUFFIX) || !name.endsWith(".bin")) {
      await removeEntry(directory, name);
      continue;
    }
    const key = name.slice(0, -".bin".length);
    onDisk.add(key);
    if (records.has(key)) continue;
    const adopted = await readOrphan(directory, name);
    if (adopted) found.set(key, adopted);
    else if (await removeEntry(directory, name)) onDisk.delete(key);
  }
  const listed = [...records].filter(([key]) => onDisk.has(key));
  records.clear();
  for (const [key, record] of [...found, ...listed]) {
    records.set(key, record);
    used += record.bytes;
  }

  const evict = async () => {
    for (const [key, record] of records) {
      if (used <= Math.min(budget, ceiling)) break;
      if (await removeEntry(directory, `${key}.bin`)) {
        records.delete(key);
        used -= record.bytes;
      }
    }
  };

  await evict();

  return {
    used(key: string) {
      const record = records.get(key);
      if (!record) return;
      records.delete(key);
      record.used = ++clock;
      records.set(key, record);
    },
    async stored(key: string, bytes: number, entry: StepCacheEntry) {
      const previous = records.get(key);
      if (previous) used -= previous.bytes;
      records.delete(key);
      records.set(key, { bytes, used: ++clock, entry });
      used += bytes;
      await evict();
    },
    entry: (key: string) => records.get(key)?.entry,
    usedBytes: () => used,
    budgetBytes: () => budget,
    async setBudget(bytes: number) {
      budget = bytes;
      await evict();
    },
    async persist() {
      const bytes = new TextEncoder().encode(JSON.stringify([...records]));
      await writeFile(directory, INDEX_FILE, [bytes]);
    },
    /** Deletes every stored result, including files the index does not know about. */
    async clear() {
      for (const name of await listNames(directory)) await removeEntry(directory, name);
      records.clear();
      used = 0;
    },
  };
}

/** A complete result file the index does not list, as the least recently used record. */
async function readOrphan(directory: FileSystemDirectoryHandle, name: string): Promise<IndexRecord | undefined> {
  try {
    const read = (start: number, length: number) => readFile(directory, name, start, length);
    const record = await decodeHeader<StepCacheEntry>(read);
    if (!record || !(await isComplete(record, read))) return undefined;
    return { bytes: recordBytes(record), used: 0, entry: record.header };
  } catch {
    return undefined;
  }
}

export type StepCacheIndex = Awaited<ReturnType<typeof createStepCacheIndex>>;
