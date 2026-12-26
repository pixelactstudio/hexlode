/**
 * A directory kept in memory, for a browser that blocks storage: with cookies blocked, the Origin
 * Private File System rejects with a SecurityError. It has the calls the run files use.
 * shortcut: a run's files stay in memory, so a very large batch can run out; blocked storage is rare.
 */

const directories = new WeakSet<FileSystemDirectoryHandle>();

export function isMemoryDirectory(directory: FileSystemDirectoryHandle) {
  return directories.has(directory);
}

function notFound(name: string) {
  return new DOMException(`"${name}" was not found.`, "NotFoundError");
}

function memoryFile(name: string): FileSystemFileHandle {
  let file = new File([], name);
  return {
    getFile: async () => file,
    async createWritable() {
      const parts: Blob[] = [];
      // A Blob copies the bytes, so the writer may reuse its buffer.
      const add = (part: BlobPart) => void parts.push(new Blob([part]));
      const commit = () => {
        file = new File(parts, name);
      };
      // A real stream, so a ZIP can be piped in, which also takes `write` and `close` directly.
      return Object.assign(new WritableStream<BlobPart>({ write: add, close: commit }), {
        write: async (part: BlobPart) => add(part),
        close: async () => commit(),
      });
    },
  } as unknown as FileSystemFileHandle;
}

/** The entry of that name, made when it is missing and `create` is set. */
function entry<T>(map: Map<string, T>, name: string, create: boolean | undefined, make: () => T) {
  let found = map.get(name);
  if (!found) {
    if (!create) throw notFound(name);
    found = make();
    map.set(name, found);
  }
  return found;
}

export function memoryDirectory(): FileSystemDirectoryHandle {
  const folders = new Map<string, FileSystemDirectoryHandle>();
  const files = new Map<string, FileSystemFileHandle>();
  const directory = {
    getDirectoryHandle: async (name: string, options?: { create?: boolean }) =>
      entry(folders, name, options?.create, memoryDirectory),
    getFileHandle: async (name: string, options?: { create?: boolean }) =>
      entry(files, name, options?.create, () => memoryFile(name)),
    async removeEntry(name: string) {
      const removed = files.delete(name) || folders.delete(name);
      if (!removed) throw notFound(name);
    },
    async *keys() {
      yield* folders.keys();
      yield* files.keys();
    },
  } as unknown as FileSystemDirectoryHandle;
  directories.add(directory);
  return directory;
}
