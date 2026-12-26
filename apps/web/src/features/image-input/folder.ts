import { EARLY_FOLDER_DROP } from "#/features/image-input/early-drop";

export interface LocalInputFile {
  file: File;
  relativePath: string;
}

interface FolderPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
}

async function collectFiles(directory: FileSystemDirectoryHandle, path: string, files: LocalInputFile[]) {
  for await (const handle of (directory as unknown as { values: () => AsyncIterable<FileSystemHandle> }).values()) {
    if (handle.name.startsWith(".")) continue;
    const relativePath = path ? `${path}/${handle.name}` : handle.name;
    if (handle.kind === "directory") {
      await collectFiles(handle as FileSystemDirectoryHandle, relativePath, files);
    } else {
      files.push({ file: await (handle as FileSystemFileHandle).getFile(), relativePath });
    }
  }
}

/** A dropped file, or every file below a dropped folder, hidden ones left out. */
async function readEntry(entry: FileSystemEntry, path: string, files: LocalInputFile[]) {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    files.push({ file, relativePath: path });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // A folder's entries come in batches, the last of them empty.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return;
    for (const child of batch) {
      if (!child.name.startsWith(".")) await readEntry(child, `${path}/${child.name}`, files);
    }
  }
}

/** The files of dropped entries, folders read all the way down, named as the folder picker names them. */
export async function entryFiles(entries: readonly FileSystemEntry[]) {
  const files: LocalInputFile[] = [];
  for (const entry of entries) await readEntry(entry, entry.name, files);
  return files;
}

/**
 * Every file of a drop, a dropped folder's too. Call it in the drop handler itself: the browser
 * empties the transfer once the handler returns.
 */
export function droppedFiles(transfer: DataTransfer): Promise<LocalInputFile[]> {
  const dropped = [...transfer.items]
    .filter((item) => item.kind === "file")
    .map((item) => ({ entry: item.webkitGetAsEntry(), file: item.getAsFile() }));
  return Promise.all(
    dropped.map(async ({ entry, file }) => {
      if (entry?.isDirectory) return entryFiles([entry]);
      return file ? [{ file, relativePath: file.name }] : [];
    }),
  ).then((lists) => lists.flat());
}

/** A folder dropped before the page was ready, read once; undefined when there was none. */
export function takeEarlyFolderDrop() {
  const early = window as Window & { [EARLY_FOLDER_DROP]?: FileSystemEntry[] };
  const entries = early[EARLY_FOLDER_DROP];
  delete early[EARLY_FOLDER_DROP];
  return entries ? entryFiles(entries) : undefined;
}

export function canPickFolder() {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

/** Every file in a folder the user picks, with paths relative to it. */
export async function pickFolderFiles() {
  const picker = (window as FolderPickerWindow).showDirectoryPicker;
  if (!picker) throw new Error("Folder selection is not supported in this browser.");
  const directory = await picker();
  const files: LocalInputFile[] = [];
  await collectFiles(directory, directory.name, files);
  return files;
}

/** A folder the user picks to receive delivered files. */
export async function pickOutputFolder() {
  const picker = (window as FolderPickerWindow).showDirectoryPicker;
  if (!picker) throw new Error("Saving to a folder is not supported in this browser.");
  return picker({ mode: "readwrite" });
}

/** Files from an `<input webkitdirectory>` fallback. */
export function filesFromInput(list: FileList) {
  return [...list]
    .filter((file) => !file.name.startsWith("."))
    .map((file) => ({
      file,
      relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
}
