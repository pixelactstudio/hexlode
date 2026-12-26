import { describe, expect, it } from "vite-plus/test";

import { droppedFiles } from "#/features/image-input/folder";

function fileEntry(name: string): FileSystemEntry {
  return {
    name,
    isFile: true,
    isDirectory: false,
    file: (done: (file: File) => void) => done(new File([name], name)),
  } as unknown as FileSystemEntry;
}

/** A folder that hands its entries out two at a time, as browsers hand them out in batches. */
function folderEntry(name: string, children: FileSystemEntry[]): FileSystemEntry {
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader() {
      let next = 0;
      return {
        readEntries(done: (entries: FileSystemEntry[]) => void) {
          done(children.slice(next, (next += 2)));
        },
      };
    },
  } as unknown as FileSystemEntry;
}

function transferOf(...items: { entry: FileSystemEntry | null; file?: File }[]) {
  return {
    items: items.map(({ entry, file }) => ({
      kind: "file",
      webkitGetAsEntry: () => entry,
      getAsFile: () => file ?? null,
    })),
  } as unknown as DataTransfer;
}

describe("dropped files", () => {
  it("reads a folder all the way down, with paths as the folder picker gives them", async () => {
    const trip = folderEntry("trip", [
      fileEntry("a.jpg"),
      fileEntry(".DS_Store"),
      folderEntry("day 1", [fileEntry("b.jpg")]),
      folderEntry(".thumbnails", [fileEntry("c.jpg")]),
      fileEntry("notes.txt"),
    ]);
    const loose = new File(["x"], "loose.png");

    const files = await droppedFiles(transferOf({ entry: trip }, { entry: null, file: loose }));

    expect(files.map((file) => file.relativePath)).toEqual([
      "trip/a.jpg",
      "trip/day 1/b.jpg",
      "trip/notes.txt",
      "loose.png",
    ]);
    expect(await files[1]?.file.text()).toBe("b.jpg");
  });
});
