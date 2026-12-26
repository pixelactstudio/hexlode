/**
 * Writing into a folder the user chose. Nothing there is ever replaced: an output whose name is
 * taken gets a counter before its extension, `photo.webp`, `photo-1.webp`, `photo-2.webp`.
 */
import { MAX_NAME_COUNTER } from "#/constants";

/** The parts of a folder handle writing outputs needs. */
export interface FolderTarget {
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemDirectoryHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemFileHandle>;
}

/** `name` with `counter` before its extension. A leading dot is not an extension. */
export function numberedName(name: string, counter: number) {
  if (counter === 0) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)}-${counter}${name.slice(dot)}` : `${name}-${counter}`;
}

/** Whether the folder has an entry with this name, file or folder. */
async function isTakenIn(folder: FolderTarget, name: string) {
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

/** The first of `name`, `name-1`, `name-2` … that the folder does not have. */
async function freeName(folder: FolderTarget, name: string) {
  for (let counter = 0; counter <= MAX_NAME_COUNTER; counter += 1) {
    const candidate = numberedName(name, counter);
    if (!(await isTakenIn(folder, candidate))) return candidate;
  }
  throw new Error(`Every name from ${name} to ${numberedName(name, MAX_NAME_COUNTER)} is taken.`);
}

/**
 * Writes a file at `path` below `root`, making its subfolders, and returns the path it was written
 * at, which differs from `path` when that name was taken.
 */
export async function copyToFolder(root: FolderTarget, path: string, file: File) {
  const segments = path.split("/");
  const leaf = segments.pop() as string;
  let directory = root;
  for (const segment of segments) directory = await directory.getDirectoryHandle(segment, { create: true });
  // shortcut: looking for a name and making the file are two calls, so two tabs writing one name
  // into one folder at the same moment can still clash; the browser has no create-only open.
  const name = await freeName(directory, leaf);
  const handle = await directory.getFileHandle(name, { create: true });
  await file.stream().pipeTo(await handle.createWritable());
  return [...segments, name].join("/");
}
