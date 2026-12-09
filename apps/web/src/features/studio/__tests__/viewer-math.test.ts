import { describe, expect, it } from "vite-plus/test";

import {
  clampZoom,
  fitZoom,
  formatZoom,
  keepInView,
  splitAt,
  stepZoom,
  wheelFactor,
  zoomAround,
} from "#/features/studio/viewer-math";

describe("viewer zoom math", () => {
  it("fits the whole image inside the viewport, leaving a margin", () => {
    expect(fitZoom({ width: 1000, height: 500 }, { width: 548, height: 548 }, 24)).toBeCloseTo(0.5);
    expect(fitZoom({ width: 500, height: 1000 }, { width: 1048, height: 548 }, 24)).toBeCloseTo(0.5);
  });

  it("enlarges a small image to fit, but no further than the largest zoom", () => {
    expect(fitZoom({ width: 100, height: 50 }, { width: 448, height: 448 }, 24)).toBeCloseTo(4);
    expect(fitZoom({ width: 2, height: 2 }, { width: 2048, height: 2048 }, 0)).toBe(clampZoom(1e9));
  });

  it("keeps zoom between the smallest and largest level", () => {
    expect(clampZoom(0)).toBeGreaterThan(0);
    expect(clampZoom(1000)).toBe(32);
    expect(clampZoom(1.5)).toBe(1.5);
  });

  it("keeps the point under the pointer still while zooming", () => {
    const view = { zoom: 1, x: 0, y: 0 };
    const zoomed = zoomAround(view, 2, { x: 100, y: -50 });
    expect(zoomed.zoom).toBe(2);
    // The image point under the pointer was 100 px right of the image centre; it is now 200.
    expect(100 - zoomed.x).toBeCloseTo(200);
    expect(-50 - zoomed.y).toBeCloseTo(-100);
  });

  it("does not move the image when the zoom is already at its limit", () => {
    const view = { zoom: 32, x: 10, y: 20 };
    expect(zoomAround(view, 2, { x: 300, y: 300 })).toEqual(view);
  });

  it("steps through round zoom levels with the buttons", () => {
    expect(stepZoom(1, 1)).toBe(1.5);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(0.8, 1)).toBe(1);
    expect(stepZoom(0.8, -1)).toBe(0.75);
    expect(stepZoom(32, 1)).toBe(32);
  });

  it("turns wheel and pinch movement into a zoom factor", () => {
    expect(wheelFactor(-100, false)).toBeGreaterThan(1);
    expect(wheelFactor(100, false)).toBeLessThan(1);
    expect(wheelFactor(100, false) * wheelFactor(-100, false)).toBeCloseTo(1);
    // A pinch on a trackpad arrives as a wheel with Ctrl and small steps, so it counts for more.
    expect(wheelFactor(-10, true)).toBeGreaterThan(wheelFactor(-10, false));
  });

  it("keeps part of the image in view however far it is dragged", () => {
    const image = { width: 400, height: 200 };
    const viewport = { width: 800, height: 600 };
    const kept = keepInView({ zoom: 1, x: 5000, y: -5000 }, image, viewport, 48);
    // The image's left edge stays 48 px inside the right edge of the viewport, and so on.
    expect(kept.x).toBe(400 / 2 + 800 / 2 - 48);
    expect(kept.y).toBe(-(200 / 2 + 600 / 2 - 48));
    expect(keepInView({ zoom: 1, x: 10, y: 10 }, image, viewport, 48)).toEqual({
      zoom: 1,
      x: 10,
      y: 10,
    });
  });

  it("names the zoom as a percentage", () => {
    expect(formatZoom(1)).toBe("100%");
    expect(formatZoom(2.5)).toBe("250%");
    expect(formatZoom(0.123)).toBe("12%");
    expect(formatZoom(0.054)).toBe("5.4%");
  });

  it("places the split at the pointer, within the viewport", () => {
    const rect = { left: 100, width: 400 };
    expect(splitAt(300, rect)).toBe(0.5);
    expect(splitAt(0, rect)).toBe(0);
    expect(splitAt(900, rect)).toBe(1);
  });
});
