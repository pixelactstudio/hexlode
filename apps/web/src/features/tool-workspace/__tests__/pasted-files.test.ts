import { describe, expect, it } from "vite-plus/test";

import { namePasted } from "#/features/tool-workspace/pasted-files";

describe("pasted images", () => {
  it("get names of their own, as browsers call each one image.png", () => {
    const picture = () => new File(["pixels"], "image.png");
    const added = namePasted([picture(), picture()], ["image.png", "photo.jpg"]);
    expect(added.map((file) => file.relativePath)).toEqual(["image-2.png", "image-3.png"]);
  });

  it("keep a name nobody else has", () => {
    expect(namePasted([new File([""], "beach.jpg")], ["photo.jpg"])[0].relativePath).toBe("beach.jpg");
  });
});
