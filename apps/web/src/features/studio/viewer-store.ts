/**
 * The Viewer's state: whether it is open, its height, what it compares, and the zoom and pan.
 * Plain TypeScript; the panel subscribes and the page's shortcut handler calls `handleKey`.
 */
import type { ViewAgainst, ViewMode } from "#/features/previews/protocol";
import {
  VIEWER_FIT_MARGIN,
  VIEWER_KEEP_VISIBLE,
  VIEWER_MAX_HEIGHT,
  VIEWER_MIN_HEIGHT,
} from "#/features/studio/constants";
import { fitZoom, keepInView, type Size, stepZoom, type View, zoomAround } from "#/features/studio/viewer-math";

export type { ViewAgainst as ViewerAgainst, ViewMode as ViewerMode };

export interface ViewerPrefs {
  open: boolean;
  height: number;
}

export interface ViewerState extends ViewerPrefs {
  mode: ViewMode;
  against: ViewAgainst;
  view: View;
  /** Whether the image is fitted, so a new image or panel size fits it again. */
  fitted: boolean;
  /** Where the compare split sits, as a share of the viewport width. */
  split: number;
  frame: { image: Size; viewport: Size } | null;
}

const clampHeight = (height: number) => Math.round(Math.min(VIEWER_MAX_HEIGHT, Math.max(VIEWER_MIN_HEIGHT, height)));

/** The view moved so enough of the image stays in the viewport. */
function contained(view: View, frame: ViewerState["frame"]): View {
  return frame ? keepInView(view, frame.image, frame.viewport, VIEWER_KEEP_VISIBLE) : view;
}

export function createViewerStore(prefs: ViewerPrefs, persist: (prefs: ViewerPrefs) => void) {
  const listeners = new Set<() => void>();
  let state: ViewerState = {
    open: prefs.open,
    height: clampHeight(prefs.height),
    mode: "output",
    against: "sample",
    view: { zoom: 1, x: 0, y: 0 },
    fitted: true,
    split: 0.5,
    frame: null,
  };

  /** Whether the user wants the Viewer open, while the results have folded it. */
  let folded = false;
  /** Whether the Viewer opens on the next visit. */
  let wanted = prefs.open;

  const set = (changes: Partial<ViewerState>) => {
    const next = { ...state, ...changes };
    if (Object.keys(changes).every((key) => next[key as keyof ViewerState] === state[key as keyof ViewerState])) return;
    if (next.open) folded = false;
    const open = next.open || folded;
    const remembered = open !== wanted || next.height !== state.height;
    wanted = open;
    state = next;
    if (remembered) persist({ open, height: state.height });
    for (const listener of listeners) listener();
  };

  const fitted = (frame: ViewerState["frame"]): View =>
    frame ? { zoom: fitZoom(frame.image, frame.viewport, VIEWER_FIT_MARGIN), x: 0, y: 0 } : state.view;

  /** A view the user chose, which stops refitting. */
  const moved = (view: View) => set({ view: contained(view, state.frame), fitted: false });

  const store = {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setOpen(open: boolean) {
      folded = false;
      set({ open });
    },
    toggle: () => store.setOpen(!state.open),
    /** Makes room for the results without changing what is remembered; `unfold` brings it back. */
    fold() {
      folded ||= state.open;
      set({ open: false });
    },
    unfold() {
      if (folded) set({ open: true });
    },
    setHeight: (height: number) => set({ height: clampHeight(height) }),
    setMode: (mode: ViewMode) => set({ mode }),
    /** Compare on, or back to the output alone. Opens the viewer when it is closed. */
    toggleCompare: () => set({ open: true, mode: state.mode === "compare" ? "output" : "compare" }),
    setAgainst: (against: ViewAgainst) => set({ against }),
    setSplit: (split: number) => set({ split: Math.min(1, Math.max(0, split)) }),
    /** The shown image's size and the viewport's, in pixels. */
    setFrame(image: Size, viewport: Size) {
      const previous = state.frame;
      const same =
        previous &&
        previous.image.width === image.width &&
        previous.image.height === image.height &&
        previous.viewport.width === viewport.width &&
        previous.viewport.height === viewport.height;
      if (same) return;
      const frame = { image, viewport };
      state = { ...state, frame };
      set({ view: state.fitted ? fitted(frame) : contained(state.view, frame) });
    },
    fit: () => set({ view: fitted(state.frame), fitted: true }),
    /** One image pixel per screen pixel, around the middle of the view. */
    actualSize: () => moved(zoomAround(state.view, 1 / state.view.zoom, { x: 0, y: 0 })),
    /** Zooms by `factor` around a point given from the viewport centre. */
    zoomBy: (factor: number, point: { x: number; y: number }) => moved(zoomAround(state.view, factor, point)),
    zoomStep: (direction: 1 | -1) =>
      moved(
        zoomAround(state.view, stepZoom(state.view.zoom, direction) / state.view.zoom, {
          x: 0,
          y: 0,
        }),
      ),
    panBy: (dx: number, dy: number) => moved({ ...state.view, x: state.view.x + dx, y: state.view.y + dy }),
    /** Viewer shortcuts: V opens or closes, C compares, 0 fits and 1 shows actual pixels. */
    handleKey(key: string) {
      if (key === "v") store.toggle();
      else if (key === "c") store.toggleCompare();
      else if (key === "0" && state.open) store.fit();
      else if (key === "1" && state.open) store.actualSize();
      else return false;
      return true;
    },
  };
  return store;
}

export type ViewerStore = ReturnType<typeof createViewerStore>;
