/** The page the stage draws is the page the engine writes. */
import { describe, expect, it } from "vite-plus/test";

import { chain, run } from "@hexlode/core/testing";
import { imagesToPdfEntry } from "@hexlode/format";
import { describePage, pageLayout } from "#/features/tool-workspace/pdf-page";

/** photo.jpg is 48 × 32. */
const PHOTO = { width: 48, height: 32 };

describe("the page of a PDF", () => {
  it.each([
    { pageSize: "a4", margin: 10 },
    { pageSize: "a4", margin: 0, orientation: "portrait" },
    { pageSize: "letter", margin: 25, orientation: "landscape" },
    { pageSize: "image", margin: 5 },
  ])("matches the engine's for %o", async (changes) => {
    const settings = imagesToPdfEntry.parseSettings(changes);
    const { files } = await run(chain(["images-to-pdf", changes]), ["photo.jpg"]);
    const source = new TextDecoder("latin1").decode(files()[0].bytes);
    const mediaBox = /\/MediaBox \[0 0 (\S+) (\S+)\]/.exec(source) ?? [];
    const matrix = /q (\S+) 0 0 (\S+) (\S+) (\S+) cm/.exec(source) ?? [];
    const page = pageLayout(settings, PHOTO);
    expect(page.width).toBeCloseTo(Number(mediaBox[1]), 1);
    expect(page.height).toBeCloseTo(Number(mediaBox[2]), 1);
    // The image is centred, so its distance from the bottom is the one from the top.
    const { box } = page;
    for (const [index, value] of [box.width, box.height, box.x, box.y].entries()) {
      expect(value).toBeCloseTo(Number(matrix[index + 1]), 1);
    }
  });

  it("is named by its paper, or measured when it follows the image", () => {
    const a4 = imagesToPdfEntry.parseSettings({ pageSize: "a4" });
    expect(describePage(a4, pageLayout(a4, PHOTO))).toBe("A4, landscape");
    const own = imagesToPdfEntry.parseSettings({ pageSize: "image", margin: 10 });
    // 960 pixels at 96 per inch are 254 mm, plus 10 mm on each side.
    expect(describePage(own, pageLayout(own, { width: 960, height: 480 }))).toBe("274 × 147 mm");
  });
});
