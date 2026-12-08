import { describe, expect, it } from "vite-plus/test";

import { freeName, noOverwriteFolder, numberedName } from "#/features/autopilot/naming";

import { FakeFolder } from "./fake-folder";

async function write(target: ReturnType<typeof noOverwriteFolder>, path: string, text: string) {
  const segments = path.split("/");
  const leaf = segments.pop() as string;
  let folder = target;
  for (const segment of segments) folder = await folder.getDirectoryHandle(segment, { create: true });
  const handle = await folder.getFileHandle(leaf, { create: true });
  await new Blob([text]).stream().pipeTo(await handle.createWritable());
}

describe("output names", () => {
  it("puts the counter before the extension", () => {
    expect(numberedName("photo.webp", 0)).toBe("photo.webp");
    expect(numberedName("photo.webp", 2)).toBe("photo-2.webp");
    expect(numberedName("archive.tar.gz", 1)).toBe("archive.tar-1.gz");
    expect(numberedName("README", 1)).toBe("README-1");
    expect(numberedName(".hidden", 1)).toBe(".hidden-1");
  });

  it("takes the first free name", async () => {
    const taken = new Set(["photo.webp", "photo-1.webp"]);
    expect(await freeName("photo.webp", (name) => Promise.resolve(taken.has(name)))).toBe("photo-2.webp");
    expect(await freeName("other.webp", (name) => Promise.resolve(taken.has(name)))).toBe("other.webp");
  });

  it("never writes over a file in the output folder or its subfolders", async () => {
    const output = new FakeFolder("out").add("photo.webp", "old", 1).add("photo-1.webp", "older", 1);
    const target = noOverwriteFolder(output.asHandle());
    await write(target, "photo.webp", "new");
    await write(target, "photo.webp", "newer");
    await write(target, "sizes/photo.webp", "a");
    await write(target, "sizes/photo.webp", "b");
    expect(await output.text("photo.webp")).toBe("old");
    expect(await output.text("photo-1.webp")).toBe("older");
    expect(await output.text("photo-2.webp")).toBe("new");
    expect(await output.text("photo-3.webp")).toBe("newer");
    const sizes = output.folders.get("sizes");
    expect(await sizes?.text("photo.webp")).toBe("a");
    expect(await sizes?.text("photo-1.webp")).toBe("b");
  });

  it("treats a folder of the same name as taken", async () => {
    const output = new FakeFolder("out");
    output.folders.set("icons", new FakeFolder("icons"));
    await write(noOverwriteFolder(output.asHandle()), "icons", "file");
    expect(await output.text("icons-1")).toBe("file");
  });
});
