/**
 * Small helpers over the Origin Private File System. Inside workers, files are written with
 * synchronous access handles; elsewhere with writable streams.
 */

import { isMemoryDirectory, memoryDirectory } from "#/opfs/memory-directory";

declare const WorkerGlobalScope: { new (): unknown } | undefined;

const APP_DIRECTORY = "hexlode";

interface SyncAccessHandle {
  read: (buffer: Uint8Array, options?: { at: number }) => number;
  write: (buffer: Uint8Array, options?: { at: number }) => number;
  truncate: (size: number) => void;
  getSize: () => number;
  flush: () => void;
  close: () => void;
}

function syncHandle(handle: FileSystemFileHandle) {
  const create = (handle as unknown as { createSyncAccessHandle?: () => Promise<SyncAccessHandle> })
    .createSyncAccessHandle;
  return inWorker() && create ? () => create.call(handle) : undefined;
}

function canMove() {
  return typeof FileSystemFileHandle !== "undefined" && "move" in FileSystemFileHandle.prototype;
}

function inWorker() {
  return typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope;
}

let inMemory: FileSystemDirectoryHandle | undefined;

/** Where run files and the step cache go: OPFS, or memory when the browser blocks storage. */
export async function appDirectory() {
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(APP_DIRECTORY, { create: true });
  } catch (reason) {
    if (!(reason instanceof DOMException && reason.name === "SecurityError")) throw reason;
    inMemory ??= memoryDirectory();
    return inMemory;
  }
}

export async function directoryAt(
  root: FileSystemDirectoryHandle,
  path: string[],
  create = true,
): Promise<FileSystemDirectoryHandle | undefined> {
  let directory = root;
  for (const name of path) {
    try {
      directory = await directory.getDirectoryHandle(name, { create });
    } catch (reason) {
      if (!create && reason instanceof DOMException && reason.name === "NotFoundError") {
        return undefined;
      }
      throw reason;
    }
  }
  return directory;
}

async function fileHandle(directory: FileSystemDirectoryHandle, name: string, create: boolean) {
  try {
    return await directory.getFileHandle(name, { create });
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "NotFoundError") return undefined;
    throw reason;
  }
}

/** The suffix of files still being written. A file left with it was cut off and can be deleted. */
export const UNFINISHED_SUFFIX = ".tmp";

type MovableHandle = FileSystemFileHandle & { move?: (name: string) => Promise<void> };

/** The browser's "no space available" error said in plain words; any other error as it is. */
export function plainStorageError(reason: unknown) {
  if (!(reason instanceof DOMException && reason.name === "QuotaExceededError")) return reason;
  return new Error(
    "This browser's storage is full. Free some disk space, clear the step cache in the Studio's settings, or run fewer images at once.",
  );
}

/**
 * Writes the parts to a file and returns the bytes written. Readers never see a file half
 * written: in workers the parts go to a temporary file that is then moved over the name, and
 * elsewhere the writable stream only replaces the file when it closes. When a write fails, the
 * file is deleted, so a reader finds nothing rather than a file cut short.
 */
export async function writeFile(
  directory: FileSystemDirectoryHandle,
  name: string,
  parts: Uint8Array[],
): Promise<number> {
  try {
    return await writeParts(directory, name, parts);
  } catch (reason) {
    throw plainStorageError(reason);
  }
}

async function writeParts(directory: FileSystemDirectoryHandle, name: string, parts: Uint8Array[]): Promise<number> {
  if (inWorker() && canMove() && !isMemoryDirectory(directory)) {
    const temporary = `${name}.${Math.random().toString(36).slice(2, 10)}${UNFINISHED_SUFFIX}`;
    const scratch = (await fileHandle(directory, temporary, true)) as MovableHandle;
    try {
      const written = await writeSync(scratch, parts);
      await moveOver(directory, scratch, name);
      return written;
    } catch (reason) {
      await removeEntry(directory, temporary);
      throw reason;
    }
  }
  const handle = (await fileHandle(directory, name, true)) as FileSystemFileHandle;
  // Without `move`, a worker writes the file in place.
  if (syncHandle(handle)) return writeInPlace(directory, name, handle, parts);
  const writable = await handle.createWritable();
  let written = 0;
  try {
    for (const part of parts) {
      await writable.write(part as Uint8Array<ArrayBuffer>);
      written += part.byteLength;
    }
    await writable.close();
  } catch (reason) {
    await writable.abort(reason).catch(() => undefined);
    await removeEntry(directory, name);
    throw reason;
  }
  return written;
}

async function writeSync(handle: FileSystemFileHandle, parts: Uint8Array[]) {
  const open = syncHandle(handle);
  if (!open) throw new Error("Synchronous OPFS access is not available.");
  const access = await open();
  let written = 0;
  try {
    access.truncate(0);
    for (const part of parts) written += access.write(part, { at: written });
    access.flush();
  } finally {
    access.close();
  }
  return written;
}

async function writeInPlace(
  directory: FileSystemDirectoryHandle,
  name: string,
  handle: FileSystemFileHandle,
  parts: Uint8Array[],
) {
  try {
    return await writeSync(handle, parts);
  } catch (reason) {
    await removeEntry(directory, name);
    throw reason;
  }
}

/** Moves a file over `name`. Browsers that refuse to replace a file get it deleted first. */
async function moveOver(directory: FileSystemDirectoryHandle, handle: MovableHandle, name: string) {
  const move = handle.move as (name: string) => Promise<void>;
  try {
    await move.call(handle, name);
  } catch {
    await removeEntry(directory, name);
    await move.call(handle, name);
  }
}

/** Reads `length` bytes from `start`, or the whole file. Undefined when the file is missing. */
export async function readFile(
  directory: FileSystemDirectoryHandle,
  name: string,
  start = 0,
  length?: number,
): Promise<Uint8Array | undefined> {
  const handle = await fileHandle(directory, name, false);
  if (!handle) return undefined;
  const openSync = syncHandle(handle);
  if (openSync) {
    const access = await openSync();
    try {
      const size = access.getSize();
      const count = Math.max(0, Math.min(length ?? size - start, size - start));
      const bytes = new Uint8Array(count);
      access.read(bytes, { at: start });
      return bytes;
    } finally {
      access.close();
    }
  }
  const file = await handle.getFile();
  const end = length === undefined ? file.size : start + length;
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

/** Reads ranges of the record file `<key>.bin`, as the record decoders ask for them. */
export function recordReader(directory: FileSystemDirectoryHandle, key: string) {
  return (start: number, length: number) => readFile(directory, `${key}.bin`, start, length);
}

export async function fileOf(directory: FileSystemDirectoryHandle, name: string) {
  const handle = await fileHandle(directory, name, false);
  return handle ? handle.getFile() : undefined;
}

export async function removeEntry(directory: FileSystemDirectoryHandle, name: string, recursive = false) {
  try {
    await directory.removeEntry(name, { recursive });
    return true;
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "NotFoundError") return true;
    return false;
  }
}

export async function listNames(directory: FileSystemDirectoryHandle) {
  const names: string[] = [];
  for await (const name of (directory as unknown as { keys: () => AsyncIterable<string> }).keys()) {
    names.push(name);
  }
  return names;
}
