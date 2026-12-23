import { describe, expect, it } from "vite-plus/test";

import { VIEWER_MAX_HEIGHT, VIEWER_MIN_HEIGHT } from "#/features/studio/constants";
import { createViewerStore } from "#/features/studio/viewer-store";

function store(open = true) {
  const saved: unknown[] = [];
  const viewer = createViewerStore({ open, height: 360 }, (prefs) => saved.push(prefs));
  return { viewer, saved };
}

const image = { width: 1000, height: 500 };
const viewport = { width: 548, height: 548 };

describe("viewer store", () => {
  it("opens and closes, and remembers both and the height", () => {
    const { viewer, saved } = store(false);
    viewer.toggle();
    expect(viewer.getState().open).toBe(true);
    viewer.setHeight(10_000);
    expect(viewer.getState().height).toBe(VIEWER_MAX_HEIGHT);
    viewer.setHeight(10);
    expect(viewer.getState().height).toBe(VIEWER_MIN_HEIGHT);
    expect(saved.at(-1)).toEqual({ open: true, height: VIEWER_MIN_HEIGHT });
  });

  it("fits the image until the user zooms, and fits again on request", () => {
    const { viewer } = store();
    viewer.setFrame(image, viewport);
    expect(viewer.getState().view).toEqual({ zoom: 0.5, x: 0, y: 0 });
    // A taller panel refits while the image is fitted.
    viewer.setFrame(image, { width: 1048, height: 1048 });
    expect(viewer.getState().view.zoom).toBe(1);
    viewer.zoomBy(2, { x: 0, y: 0 });
    viewer.setFrame(image, viewport);
    expect(viewer.getState().view.zoom).toBe(2);
    viewer.fit();
    expect(viewer.getState().view).toEqual({ zoom: 0.5, x: 0, y: 0 });
  });

  it("shows actual pixels at 1:1 around the middle of the view", () => {
    const { viewer } = store();
    viewer.setFrame(image, viewport);
    viewer.panBy(40, 0);
    viewer.actualSize();
    expect(viewer.getState().view).toEqual({ zoom: 1, x: 80, y: 0 });
    expect(viewer.getState().fitted).toBe(false);
  });

  it("steps the zoom with the buttons and keeps the image in view while panning", () => {
    const { viewer } = store();
    viewer.setFrame(image, viewport);
    viewer.zoomStep(1);
    expect(viewer.getState().view.zoom).toBe(0.75);
    viewer.panBy(100_000, 0);
    expect(viewer.getState().view.x).toBeLessThan(1000);
  });

  it("toggles compare from the keyboard, opening the viewer if needed", () => {
    const { viewer } = store(false);
    expect(viewer.handleKey("c")).toBe(true);
    expect(viewer.getState()).toMatchObject({ open: true, mode: "compare" });
    viewer.handleKey("c");
    expect(viewer.getState().mode).toBe("output");
    viewer.setMode("diff");
    viewer.handleKey("c");
    expect(viewer.getState().mode).toBe("compare");
  });

  it("handles V, 0 and 1 and leaves other keys alone", () => {
    const { viewer } = store();
    viewer.setFrame(image, viewport);
    expect(viewer.handleKey("1")).toBe(true);
    expect(viewer.getState().view.zoom).toBe(1);
    expect(viewer.handleKey("0")).toBe(true);
    expect(viewer.getState().view.zoom).toBe(0.5);
    expect(viewer.handleKey("v")).toBe(true);
    expect(viewer.getState().open).toBe(false);
    // Zoom keys do nothing while the viewer is closed, so they stay free for the canvas.
    expect(viewer.handleKey("1")).toBe(false);
    expect(viewer.handleKey("x")).toBe(false);
  });

  it("comes back after the results folded it, and remembers it as open", () => {
    const saved: { open: boolean; height: number }[] = [];
    const viewer = createViewerStore({ open: true, height: 300 }, (prefs) => saved.push(prefs));
    viewer.fold();
    expect(viewer.getState().open).toBe(false);
    viewer.setHeight(320);
    expect(saved).toEqual([{ open: true, height: 320 }]);
    viewer.unfold();
    expect(viewer.getState().open).toBe(true);
  });

  it("stays closed after the results when the user had closed it", () => {
    const viewer = createViewerStore({ open: false, height: 300 }, () => {});
    viewer.fold();
    viewer.unfold();
    expect(viewer.getState().open).toBe(false);
  });

  it("keeps the split inside the image", () => {
    const { viewer } = store();
    viewer.setSplit(1.4);
    expect(viewer.getState().split).toBe(1);
    viewer.setSplit(0.3);
    expect(viewer.getState().split).toBe(0.3);
  });

  it("tells subscribers about changes", () => {
    const { viewer } = store();
    let calls = 0;
    const stop = viewer.subscribe(() => {
      calls += 1;
    });
    viewer.setAgainst("input");
    stop();
    viewer.setAgainst("sample");
    expect(calls).toBe(1);
    expect(viewer.getState().against).toBe("sample");
  });
});
