import { describe, expect, it } from "vite-plus/test";

import { linkTooLongMessage } from "#/features/pipelines/link-message";
import { line } from "#/features/pipelines/templates";

describe("a pipeline too big for a link", () => {
  it("names the logo when the pipeline holds one, and says to send the file", () => {
    const marked = line([["mark", "image-watermark", { logo: { name: "logo.png" } }]]);
    expect(linkTooLongMessage({ name: "Shop", pipeline: marked })).toBe(
      "The logo makes this pipeline too big for a link. Send the .hexlode file instead.",
    );
    const plain = line([["mark", "image-watermark", { logo: null }]]);
    expect(linkTooLongMessage({ name: "Shop", pipeline: plain })).toBe(
      "This pipeline is too big for a link. Send the .hexlode file instead.",
    );
  });
});
