import { describe, expect, it } from "vite-plus/test";

import { directoryAt, listNames, readFile, removeEntry, writeFile } from "#/opfs/files";
import { isMemoryDirectory, memoryDirectory } from "#/opfs/memory-directory";

const bytes = new TextEncoder().encode("hexlode");

async function nested(root: FileSystemDirectoryHandle) {
  return (await directoryAt(root, ["runs", "one"])) as FileSystemDirectoryHandle;
}

describe("the directory kept in memory", () => {
  it("gives back what was written, whole and in part, and lets go of it", async () => {
    const root = memoryDirectory();
    const directory = await nested(root);
    expect(isMemoryDirectory(directory)).toBe(true);
    await writeFile(directory, "a.bin", [bytes.subarray(0, 3), bytes.subarray(3)]);
    expect(await readFile(directory, "a.bin")).toEqual(bytes);
    expect(await readFile(directory, "a.bin", 3, 4)).toEqual(bytes.subarray(3));
    expect(await listNames(directory)).toEqual(["a.bin"]);
    await removeEntry(directory, "a.bin");
    expect(await readFile(directory, "a.bin")).toBeUndefined();
    expect(await directoryAt(root, ["runs", "two"], false)).toBeUndefined();
  });

  it("takes a stream piped into a file, as a ZIP is", async () => {
    const directory = await nested(memoryDirectory());
    const handle = await directory.getFileHandle("out.zip", { create: true });
    await (new Blob([bytes]).stream() as ReadableStream<Uint8Array>).pipeTo(await handle.createWritable());
    expect(await readFile(directory, "out.zip")).toEqual(bytes);
  });
});

describe("a full storage", () => {
  it("says so in plain words, whatever the browser calls it", async () => {
    const directory = {
      getFileHandle: async () => ({
        createWritable: async () => {
          throw new DOMException("No space available for this operation", "QuotaExceededError");
        },
      }),
      removeEntry: async () => {},
    } as unknown as FileSystemDirectoryHandle;
    await expect(writeFile(directory, "a.bin", [bytes])).rejects.toThrow("This browser's storage is full.");
  });
});
