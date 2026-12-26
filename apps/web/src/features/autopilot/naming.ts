/**
 * Autopilot never writes over a file: an output whose name is taken gets a counter before its
 * extension, `photo.webp`, `photo-1.webp`, `photo-2.webp`.
 */
import type { FolderTarget } from "@hexlode/host-browser";

import { MAX_NAME_COUNTER } from "#/features/autopilot/constants";

/** `name` with `counter` before its extension. A leading dot is not an extension. */
export function numberedName(name: string, counter: number) {
  if (counter === 0) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)}-${counter}${name.slice(dot)}` : `${name}-${counter}`;
}

/** The first of `name`, `name-1`, `name-2` … that `isTaken` says is free. */
export async function freeName(name: string, isTaken: (candidate: string) => Promise<boolean>) {
  for (let counter = 0; counter <= MAX_NAME_COUNTER; counter += 1) {
    const candidate = numberedName(name, counter);
    if (!(await isTaken(candidate))) return candidate;
  }
  throw new Error(`Every name from ${name} to ${numberedName(name, MAX_NAME_COUNTER)} is taken.`);
}

/** The parts of a folder handle writing outputs needs. */
export type OutputFolder = Pick<FileSystemDirectoryHandle, "getFileHandle" | "getDirectoryHandle">;

/** Whether the folder has an entry with this name, file or folder. */
async function isTakenIn(folder: OutputFolder, name: string) {
  try {
    await folder.getFileHandle(name);
    return true;
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "NotFoundError") return false;
    // A folder of that name is taken too.
    if (reason instanceof DOMException && reason.name === "TypeMismatchError") return true;
    throw reason;
  }
}

/**
 * A folder for Output nodes to deliver into that never replaces a file. Subfolders an output
 * names are made as needed and keep the same rule. `onCreate` hears of every file made.
 */
export function noOverwriteFolder(folder: OutputFolder, onCreate?: () => void): FolderTarget {
  return {
    async getDirectoryHandle(name, options) {
      const inner = await folder.getDirectoryHandle(name, options);
      // Output delivery only calls these two methods on a subfolder, so the wrapper stands in.
      return noOverwriteFolder(inner, onCreate) as unknown as FileSystemDirectoryHandle;
    },
    async getFileHandle(name, options) {
      if (!options?.create) return folder.getFileHandle(name, options);
      const free = await freeName(name, (candidate) => isTakenIn(folder, candidate));
      const handle = await folder.getFileHandle(free, { create: true });
      onCreate?.();
      return handle;
    },
  };
}
