import { downloadZip } from "client-zip";
import { RUN_LOCK_PREFIX } from "#/constants";
import {
  compareWaiting,
  createNameResolver,
  inInputOrder,
  type Delivery,
  type Item,
  type ItemMeta,
  type OutputSink,
  type OutputStore,
  type SpilledEntry,
  type SpillStore,
} from "@hexlode/core/engine";
import { directoryAt, fileOf, listNames, plainStorageError, recordReader, removeEntry, writeFile } from "#/opfs/files";
import { isMemoryDirectory } from "#/opfs/memory-directory";
import { decodeBlob, decodeHeader, encodeRecord, isComplete } from "#/opfs/record-file";

export const RUNS_PATH = ["runs"];

export function runPath(runId: string) {
  return [...RUNS_PATH, runId];
}

/**
 * Marks a run as in use until the returned function is called, so other tabs keep its files. The
 * browser releases the mark when the tab closes.
 */
export function holdRun(runId: string): Promise<() => void> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return Promise.resolve(() => {});
  return new Promise((held) => {
    locks
      .request(`${RUN_LOCK_PREFIX}${runId}`, () => new Promise<void>((release) => held(() => release())))
      // Blocked storage also denies locks, and no other tab can then see this run's files.
      .catch(() => held(() => {}));
  });
}

async function heldRuns() {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return new Set<string>();
  const { held = [] } = await locks.query().catch(() => ({ held: [] }));
  return new Set(
    held.flatMap(({ name }) => (name?.startsWith(RUN_LOCK_PREFIX) ? [name.slice(RUN_LOCK_PREFIX.length)] : [])),
  );
}

/**
 * Deletes files of earlier runs. Called when a run starts and on each visit. Keeps runs a tab
 * still holds with `holdRun`.
 */
export async function clearRuns(root: FileSystemDirectoryHandle, keep?: string) {
  const runs = await directoryAt(root, RUNS_PATH);
  if (!runs) return;
  const held = await heldRuns();
  for (const name of await listNames(runs)) {
    if (name !== keep && !held.has(name)) await removeEntry(runs, name, true);
  }
}

/** Opens each node's folder once, instead of for every file. A failed open is tried again. */
function nodeDirectories(root: FileSystemDirectoryHandle, path: string[]) {
  const opened = new Map<string, Promise<FileSystemDirectoryHandle>>();
  return (nodeId: string) => {
    let directory = opened.get(nodeId);
    if (!directory) {
      directory = directoryAt(root, [...path, nodeId]) as Promise<FileSystemDirectoryHandle>;
      opened.set(nodeId, directory);
      directory.catch(() => opened.delete(nodeId));
    }
    return directory;
  };
}

let sequence = 0;

export interface WrittenOutput {
  nodeId: string;
  name: string;
  file: string;
  size: number;
  /** Index of the source item the file came from. */
  source?: number;
  /** The file itself, when the worker's storage is its memory, which the page cannot read. */
  bytes?: Uint8Array;
}

/** Worker side of Output nodes: saves each item's bytes to OPFS and reports it. */
export function createOpfsOutputSink(
  root: FileSystemDirectoryHandle,
  runId: string,
  report: (written: WrittenOutput) => void,
): OutputSink {
  const directory = nodeDirectories(root, [...runPath(runId), "output"]);
  const prefix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    async write(nodeId, name, bytes, source) {
      sequence += 1;
      const file = `${prefix}-${sequence}.bin`;
      const written = { nodeId, name, file, ...(source === undefined ? {} : { source }) };
      if (isMemoryDirectory(root)) {
        // A copy, since a view would send its whole buffer along.
        report({ ...written, size: bytes.byteLength, bytes: bytes.slice() });
        return;
      }
      report({ ...written, size: await writeFile(await directory(nodeId), file, [bytes]) });
    },
  };
}

export interface FolderTarget {
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemDirectoryHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemFileHandle>;
}

/**
 * Main-thread side of Output nodes. Records what workers saved and builds each delivery by
 * streaming a ZIP from OPFS into OPFS, so the browser receives a file backed by storage.
 */
export function createOpfsOutputStore(
  root: FileSystemDirectoryHandle,
  runId: string,
  options: {
    folders?: Map<string, FolderTarget>;
    archiveNames?: Map<string, string>;
    /** Deliver a single file as itself instead of in a ZIP. */
    singleFileAsIs?: boolean;
  } = {},
): OutputStore & { record: (written: WrittenOutput) => void } {
  const written = new Map<string, (Omit<WrittenOutput, "bytes"> & { blob?: File })[]>();
  const outputDirectory = (nodeId: string) =>
    directoryAt(root, [...runPath(runId), "output", nodeId]) as Promise<FileSystemDirectoryHandle>;

  return {
    record({ bytes, ...entry }) {
      const blob = bytes ? new File([bytes as Uint8Array<ArrayBuffer>], entry.file) : undefined;
      written.set(entry.nodeId, [...(written.get(entry.nodeId) ?? []), { ...entry, blob }]);
    },
    async write() {
      throw new Error("Workers write output files; the main thread only records them.");
    },
    async deliver(nodeId): Promise<Delivery> {
      const entries = inInputOrder(written.get(nodeId) ?? []);
      const resolve = createNameResolver();
      const directory = await outputDirectory(nodeId);
      const files = await Promise.all(
        entries.map(async (entry) => ({
          name: resolve(entry.name),
          file: entry.blob ?? ((await fileOf(directory, entry.file)) as File),
          stored: entry.file,
          source: entry.source,
        })),
      );
      const summary = files.map(({ name, file, source }) => ({
        name,
        size: file.size,
        ...(source === undefined ? {} : { source }),
      }));
      const bytes = summary.reduce((total, file) => total + file.size, 0);
      const folder = options.folders?.get(nodeId);
      if (folder) {
        for (const { name, file } of files) await copyToFolder(folder, name, file);
        for (const { stored } of files) await removeEntry(directory, stored);
        return { nodeId, files: summary, bytes };
      }
      if (files.length === 0) return { nodeId, files: summary, bytes };
      const only = files.length === 1 ? files[0] : undefined;
      if (options.singleFileAsIs && only) {
        const leaf = only.name.split("/").pop() as string;
        return { nodeId, files: summary, bytes, archive: new File([only.file], leaf) };
      }
      const deliveries = (await directoryAt(root, [...runPath(runId), "deliveries"])) as FileSystemDirectoryHandle;
      const zipName = `${nodeId}.zip`;
      const handle = await deliveries.getFileHandle(zipName, { create: true });
      const zip = downloadZip(files.map(({ name, file }) => ({ name, input: file, lastModified: file.lastModified })));
      try {
        await (zip.body as ReadableStream<Uint8Array>).pipeTo(await handle.createWritable());
      } catch (reason) {
        throw plainStorageError(reason);
      }
      const archive = await handle.getFile();
      // The ZIP now holds the items; the single files are no longer needed.
      for (const { stored } of files) await removeEntry(directory, stored);
      const archiveName = options.archiveNames?.get(nodeId) ?? "hexlode";
      return {
        nodeId,
        files: summary,
        bytes,
        archive: new File([archive], `${archiveName}.zip`, { type: "application/zip" }),
      };
    },
  };
}

async function copyToFolder(root: FolderTarget, path: string, file: File) {
  const segments = path.split("/");
  const leaf = segments.pop() as string;
  let directory = root;
  for (const segment of segments) directory = await directory.getDirectoryHandle(segment, { create: true });
  const handle = await directory.getFileHandle(leaf, { create: true });
  const writable = await handle.createWritable();
  await file.stream().pipeTo(writable);
}

interface SpillHeader {
  key: string;
  order: number[];
  meta: ItemMeta;
}

/** Items waiting at combining nodes, stored per run in OPFS so any worker can read them. */
export function createOpfsSpillStore(
  root: FileSystemDirectoryHandle,
  runId: string,
  storable: (item: Item) => unknown,
): SpillStore {
  const directory = nodeDirectories(root, [...runPath(runId), "spill"]);
  return {
    async put(nodeId, { id, key, order }, item) {
      const { parts } = encodeRecord<SpillHeader>({ key, order, meta: item.meta }, [storable(item)]);
      await writeFile(await directory(nodeId), `${id}.bin`, parts);
    },
    async list(nodeId) {
      const dir = await directory(nodeId);
      const entries: SpilledEntry[] = [];
      for (const name of await listNames(dir)) {
        if (!name.endsWith(".bin")) continue;
        const id = name.slice(0, -".bin".length);
        const read = recordReader(dir, id);
        const record = await decodeHeader<SpillHeader>(read);
        if (!record || !(await isComplete(record, read))) continue;
        const { key, order, meta } = record.header;
        entries.push({ id, key, order, meta });
      }
      return entries.toSorted(compareWaiting);
    },
    async load(nodeId, id) {
      const dir = await directory(nodeId);
      const read = recordReader(dir, id);
      const record = await decodeHeader<SpillHeader>(read);
      if (!record) throw new Error("The waiting item is missing.");
      return { meta: record.header.meta, payload: await decodeBlob(record, 0, read) };
    },
  };
}
