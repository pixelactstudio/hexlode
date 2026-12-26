import { describe, expect, it } from "vite-plus/test";

import { numberedName } from "#/opfs/folder-output";

describe("output names", () => {
  it("puts the counter before the extension", () => {
    expect(numberedName("photo.webp", 0)).toBe("photo.webp");
    expect(numberedName("photo.webp", 2)).toBe("photo-2.webp");
    expect(numberedName("archive.tar.gz", 1)).toBe("archive.tar-1.gz");
    expect(numberedName("README", 1)).toBe("README-1");
    expect(numberedName(".hidden", 1)).toBe(".hidden-1");
  });
});
