import { describe, expect, it } from "vite-plus/test";

import { scrollToShow, steppedSample, stripWindow } from "#/features/studio/sample-strip";

describe("stripWindow", () => {
  it("mounts only the images in view, plus a few either side", () => {
    // 1,000 images 80 pixels apart; the strip shows 800 pixels from 4,000.
    expect(stripWindow({ scroll: 4000, viewport: 800, itemSize: 80, count: 1000, overscan: 2 })).toEqual({
      start: 48,
      end: 62,
    });
  });

  it("stays within the list at both ends", () => {
    expect(stripWindow({ scroll: 0, viewport: 800, itemSize: 80, count: 5, overscan: 2 })).toEqual({
      start: 0,
      end: 5,
    });
    expect(stripWindow({ scroll: 99_999, viewport: 800, itemSize: 80, count: 20, overscan: 2 })).toEqual({
      start: 8,
      end: 20,
    });
  });
});

describe("steppedSample", () => {
  const files = ["a", "b", "c"];

  it("moves to the next or previous image and stops at the ends", () => {
    expect(steppedSample(files, "b", 1)).toBe(2);
    expect(steppedSample(files, "b", -1)).toBe(0);
    expect(steppedSample(files, "c", 1)).toBeNull();
    expect(steppedSample(files, "a", -1)).toBeNull();
  });

  it("starts at the first image when no sample is set", () => {
    expect(steppedSample(files, null, 1)).toBe(0);
    expect(steppedSample([], null, 1)).toBeNull();
  });
});

describe("scrollToShow", () => {
  const view = { viewport: 400, itemSize: 80 };

  it("scrolls only when the image is outside the view", () => {
    expect(scrollToShow(2, { ...view, scroll: 0 })).toBeNull();
    expect(scrollToShow(9, { ...view, scroll: 0 })).toBe(400);
    expect(scrollToShow(1, { ...view, scroll: 400 })).toBe(80);
  });
});
