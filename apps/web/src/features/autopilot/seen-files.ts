/**
 * Which files of a watched folder are new or changed: a rule remembers each file it has seen by
 * name, size and date, and a file runs again only when one of them changes.
 */
import { MAX_FILE_BYTES, MAX_FILES_PER_POLL, MAX_LISTED_FILES, MAX_SEEN_FILES } from "#/features/autopilot/constants";
import type { ListedFile, SeenFile, WatchedFolder } from "#/features/autopilot/types";

/** The files at the top of a folder, without hidden files and subfolders, up to `limit`. */
export async function listFiles(folder: WatchedFolder, limit = MAX_LISTED_FILES): Promise<ListedFile[]> {
  const files: ListedFile[] = [];
  for await (const entry of folder.values()) {
    if (files.length >= limit) break;
    if (entry.kind !== "file" || entry.name.startsWith(".")) continue;
    const handle = entry;
    const file = await handle.getFile();
    files.push({
      name: handle.name,
      size: file.size,
      lastModified: file.lastModified,
      getFile: () => handle.getFile(),
    });
  }
  return files;
}

function isSame(a: SeenFile, b: SeenFile) {
  return a.size === b.size && a.lastModified === b.lastModified;
}

/**
 * The files that have the size and date they had at the look before. One still being copied
 * into the folder has not, so it waits until it stops changing.
 */
export function settled(listed: ListedFile[], before: ReadonlyMap<string, SeenFile> | undefined) {
  return listed.filter((file) => {
    const earlier = before?.get(file.name);
    return earlier !== undefined && isSame(earlier, file);
  });
}

/**
 * The files to run now: new or changed since last seen, oldest first, at most `perPoll`. Files
 * over the size limit are set apart, and `waiting` counts the files left for the next look.
 */
export function pickNew(
  listed: ListedFile[],
  seen: ReadonlyMap<string, SeenFile>,
  { perPoll = MAX_FILES_PER_POLL, maxBytes = MAX_FILE_BYTES } = {},
) {
  const changed = listed
    .filter((file) => {
      const known = seen.get(file.name);
      return !known || !isSame(known, file);
    })
    .toSorted((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name));
  const tooLarge = changed.filter((file) => file.size > maxBytes);
  const fitting = changed.filter((file) => file.size <= maxBytes);
  return { run: fitting.slice(0, perPoll), tooLarge, waiting: Math.max(0, fitting.length - perPoll) };
}

/** `seen` with these files remembered as they are now, keeping the newest `limit` entries. */
export function remember(
  seen: ReadonlyMap<string, SeenFile>,
  files: readonly SeenFile[],
  limit = MAX_SEEN_FILES,
): Map<string, SeenFile> {
  const next = new Map(seen);
  for (const { name, size, lastModified } of files) {
    // Deleting first moves the file to the end, so the oldest entries are forgotten first.
    next.delete(name);
    next.set(name, { name, size, lastModified });
  }
  for (const name of next.keys()) {
    if (next.size <= limit) break;
    next.delete(name);
  }
  return next;
}
