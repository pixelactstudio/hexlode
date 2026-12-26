/**
 * A folder in memory with the parts of a FileSystemDirectoryHandle that Autopilot uses: listing,
 * opening and creating files and subfolders, writing through a stream, and comparing entries.
 */
type Entry =
  | { readonly kind: "file"; readonly name: string; getFile: () => Promise<File> }
  | { readonly kind: "directory"; readonly name: string };

function iterate<T>(items: T[]): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]: () => {
      let index = 0;
      return {
        next: (): Promise<IteratorResult<T>> => {
          const item = items[index];
          index += 1;
          return Promise.resolve(item === undefined ? { value: undefined, done: true } : { value: item, done: false });
        },
      };
    },
  };
}

export class FakeFolder {
  readonly kind = "directory";
  readonly files = new Map<string, File>();
  readonly folders = new Map<string, FakeFolder>();
  /** The names of files opened for writing, in order. */
  readonly writes: string[] = [];
  /** What the browser says about using the folder; `prompt` until the user allows it again. */
  permission: PermissionState = "granted";
  /** The write that fails, counting from 1, as on a full disk. */
  failingWrite?: number;

  constructor(readonly name: string) {}

  /** Puts a file in the folder, as if someone saved it there. */
  add(name: string, content: string, lastModified: number) {
    this.files.set(name, new File([content], name, { lastModified }));
    return this;
  }

  /** The text of a file, for checking what was written. */
  text(name: string) {
    const file = this.files.get(name);
    if (!file) throw new Error(`No file ${name} in ${this.name}`);
    return file.text();
  }

  values(): AsyncIterable<Entry> {
    const entries: Entry[] = [
      ...[...this.files].map(([name, file]) => ({
        kind: "file" as const,
        name,
        getFile: () => Promise.resolve(file),
      })),
      ...[...this.folders.keys()].map((name) => ({ kind: "directory" as const, name })),
    ];
    return iterate(entries);
  }

  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle> {
    if (this.folders.has(name)) return Promise.reject(new DOMException(name, "TypeMismatchError"));
    if (!this.files.has(name) && !options?.create) return Promise.reject(new DOMException(name, "NotFoundError"));
    const handle = {
      kind: "file",
      name,
      getFile: () => Promise.resolve(this.files.get(name) ?? new File([], name)),
      createWritable: () => {
        this.writes.push(name);
        if (this.writes.length === this.failingWrite) {
          return Promise.reject(new DOMException("The disk is full.", "QuotaExceededError"));
        }
        const chunks: BlobPart[] = [];
        return Promise.resolve(
          new WritableStream<BlobPart>({
            write: (chunk) => {
              chunks.push(chunk);
            },
            close: () => {
              this.files.set(name, new File(chunks, name));
            },
          }),
        );
      },
    };
    return Promise.resolve(handle as unknown as FileSystemFileHandle);
  }

  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FileSystemDirectoryHandle> {
    if (this.files.has(name)) return Promise.reject(new DOMException(name, "TypeMismatchError"));
    let folder = this.folders.get(name);
    if (!folder) {
      if (!options?.create) return Promise.reject(new DOMException(name, "NotFoundError"));
      folder = new FakeFolder(name);
      this.folders.set(name, folder);
    }
    return Promise.resolve(folder.asHandle());
  }

  queryPermission() {
    return Promise.resolve(this.permission);
  }

  requestPermission() {
    this.permission = "granted";
    return Promise.resolve(this.permission);
  }

  isSameEntry(other: unknown) {
    return Promise.resolve(other === this);
  }

  /** This folder where a real handle is expected. */
  asHandle() {
    return this as unknown as FileSystemDirectoryHandle;
  }
}
