import { describe, expect, it } from "vite-plus/test";

import type { SeenFile } from "#/features/autopilot/types";
import { listFiles, pickNew, remember } from "#/features/autopilot/seen-files";

import { FakeFolder } from "./fake-folder";

const names = (files: { name: string }[]) => files.map((file) => file.name);

describe("seen files", () => {
  it("lists the files at the top of a folder, without hidden files and subfolders", async () => {
    const folder = new FakeFolder("in").add("a.jpg", "aaa", 10).add(".DS_Store", "x", 10).add("b.png", "b", 20);
    folder.folders.set("done", new FakeFolder("done").add("c.jpg", "c", 30));
    const listed = await listFiles(folder);
    expect(listed.map(({ name, size, lastModified }) => ({ name, size, lastModified }))).toEqual([
      { name: "a.jpg", size: 3, lastModified: 10 },
      { name: "b.png", size: 1, lastModified: 20 },
    ]);
    expect(await (await listed[0]?.getFile())?.text()).toBe("aaa");
    expect(names(await listFiles(folder, 1))).toEqual(["a.jpg"]);
  });

  it("picks new and changed files, oldest first, and leaves the rest", async () => {
    const folder = new FakeFolder("in")
      .add("kept.jpg", "same", 5)
      .add("edited.jpg", "longer now", 7)
      .add("new.jpg", "n", 3)
      .add("touched.jpg", "t", 9);
    const seen = new Map<string, SeenFile>([
      ["kept.jpg", { name: "kept.jpg", size: 4, lastModified: 5 }],
      ["edited.jpg", { name: "edited.jpg", size: 4, lastModified: 7 }],
      ["touched.jpg", { name: "touched.jpg", size: 1, lastModified: 8 }],
    ]);
    const picked = pickNew(await listFiles(folder), seen);
    expect(names(picked.run)).toEqual(["new.jpg", "edited.jpg", "touched.jpg"]);
    expect(picked.tooLarge).toEqual([]);
    expect(picked.waiting).toBe(0);

    const afterRun = remember(seen, picked.run);
    expect(pickNew(await listFiles(folder), afterRun).run).toEqual([]);
  });

  it("runs a few files per look and sets large ones apart", async () => {
    const folder = new FakeFolder("in")
      .add("1.jpg", "1", 1)
      .add("2.jpg", "2", 2)
      .add("3.jpg", "3", 3)
      .add("huge.jpg", "0123456789", 4);
    const picked = pickNew(await listFiles(folder), new Map(), { perPoll: 2, maxBytes: 5 });
    expect(names(picked.run)).toEqual(["1.jpg", "2.jpg"]);
    expect(names(picked.tooLarge)).toEqual(["huge.jpg"]);
    expect(picked.waiting).toBe(1);
  });

  it("remembers a bounded number of files, forgetting the oldest first", () => {
    const file = (name: string, size = 1): SeenFile => ({ name, size, lastModified: 1 });
    const seen = remember(new Map(), [file("a"), file("b"), file("c")], 3);
    const next = remember(seen, [file("a", 2), file("d")], 3);
    expect([...next.keys()]).toEqual(["c", "a", "d"]);
    expect(next.get("a")).toEqual({ name: "a", size: 2, lastModified: 1 });
  });
});
