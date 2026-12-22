import { describe, expect, it, vi } from "vite-plus/test";

import type { LocalInputFile } from "#/features/image-input/folder";
import { createImageTray } from "#/features/image-input/tray";

function image(name: string, content = name): LocalInputFile {
  return { file: new File([content], name, { lastModified: 1 }), relativePath: name };
}

describe("the image tray", () => {
  it("keeps images in the order they came and leaves out a file added twice", () => {
    const tray = createImageTray();
    tray.add([image("a.jpg"), image("b.jpg")]);
    // The same file, picked again: a new File object with the same name, size and date.
    tray.add([image("a.jpg"), image("c.jpg")]);
    expect(tray.get().map(({ relativePath }) => relativePath)).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
    // Same name, other content: a different image.
    tray.add([image("a.jpg", "changed")]);
    expect(tray.get()).toHaveLength(4);
  });

  it("tells pages about changes, and only about changes", () => {
    const tray = createImageTray();
    const listener = vi.fn();
    const stop = tray.subscribe(listener);
    tray.clear();
    tray.add([]);
    expect(listener).not.toHaveBeenCalled();
    tray.add([image("a.jpg")]);
    tray.add([image("a.jpg")]);
    expect(listener).toHaveBeenCalledTimes(1);
    tray.clear();
    expect(tray.get()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    tray.add([image("b.jpg")]);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
