/** Settings edits to one node within this window become one undo step. */
export const SETTINGS_UNDO_WINDOW_MS = 800;
export const MAX_UNDO_STEPS = 100;
/** Below this width the Studio shows a message instead of the canvas. */
export const STUDIO_MIN_WIDTH = 1024;
/** Preparing a run waits this long after the last change. Previews follow sooner. */
export const PREVIEW_DEBOUNCE_MS = 250;
export const NODE_DRAG_TYPE = "application/x-hexlode-node";
/**
 * How the canvas frames a pipeline: never larger than life, small enough to frame a large pipeline
 * whole, and clear of the zoom buttons on the left and the run dock along the bottom.
 */
export const FIT_VIEW = {
  padding: { left: "64px" as const, right: 0.06, top: 0.08, bottom: "88px" as const },
  maxZoom: 1,
  minZoom: 0.25,
};
/** Framing after a shortcut or a tidy layout glides there. */
export const FIT_VIEW_DURATION_MS = 320;
/** The canvas frames the pipeline again once its size has been still for this long. */
export const FIT_VIEW_DELAY_MS = 120;
/** The canvas grid; arrow keys nudge the selected nodes one step, or the large step with Shift. */
export const GRID_STEP = 20;
export const NUDGE_STEP_LARGE = 100;
/** A tidy layout's spacing between columns and between nodes in a column. */
export const LAYOUT_COLUMN_GAP = 100;
export const LAYOUT_ROW_GAP = 40;
/** The least space a node dropped into a connection keeps from its neighbours. */
export const INSERT_GAP = 60;
/** The height assumed for a node the canvas has not measured yet. */
export const LAYOUT_NODE_HEIGHT = 80;
export const TIDY_DURATION_MS = 360;
/** The quick add popover, and the room it keeps from the canvas edges. */
export const QUICK_ADD_WIDTH = 340;
export const QUICK_ADD_MAX_HEIGHT = 440;
export const QUICK_ADD_MARGIN = 12;
/** Pipelines with more nodes than this start with the minimap shown; smaller ones fit the view. */
export const MINIMAP_NODES = 12;
/** The minimap shows only on a canvas at least this large. */
export const MINIMAP_MIN_WIDTH = 760;
export const MINIMAP_MIN_HEIGHT = 520;
/** A duplicated node appears this far below and to the right of the original. */
export const DUPLICATE_OFFSET = 40;
/** The draft of the open pipeline is written this long after the last change. */
export const DRAFT_SAVE_DELAY_MS = 400;

/** The node library, and the rail of icons it folds into. */
export const LIBRARY_WIDTH = 248;
export const LIBRARY_RAIL_WIDTH = 56;

export const INSPECTOR_WIDTH = 380;

/** How the library folds and the inspector slides in and out. */
export const PANEL_SPRING = { type: "spring", stiffness: 420, damping: 40 } as const;
/** How long content takes to fade when the library folds or the inspector changes node. */
export const PANEL_FADE_SECONDS = 0.15;

/** The Viewer below the canvas: its height when first opened, and how small or tall it may be. */
export const VIEWER_DEFAULT_HEIGHT = 360;
export const VIEWER_MIN_HEIGHT = 200;
export const VIEWER_MAX_HEIGHT = 900;
/** The canvas keeps at least this much height when the Viewer is dragged taller. */
export const VIEWER_CANVAS_MIN_HEIGHT = 160;
/** Zoom limits, and the levels the zoom buttons step through. */
export const VIEWER_MIN_ZOOM = 0.05;
export const VIEWER_MAX_ZOOM = 32;
export const VIEWER_ZOOM_LEVELS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32] as const;
/** Fit leaves this much room around the image. */
export const VIEWER_FIT_MARGIN = 24;
/** However far the image is dragged, this much of it stays in view. */
export const VIEWER_KEEP_VISIBLE = 48;
/** How strongly a wheel step and a trackpad pinch (a wheel with Ctrl) zoom. */
export const VIEWER_WHEEL_SPEED = 0.0015;
export const VIEWER_PINCH_SPEED = 0.01;

/** The sample strip: one image's width plus the gap after it, in pixels. */
export const STRIP_ITEM_SIZE = 72;
/** Images mounted either side of the visible part of the strip. */
export const STRIP_OVERSCAN = 6;
/** Strip thumbnails kept while the page is open, so scrolling back does not draw them again. */
export const STRIP_KEEP_THUMBNAILS = 300;
/** The longest edge of a strip thumbnail: twice its shown size, for sharp high-density screens. */
export const STRIP_THUMBNAIL_EDGE = 128;

/** Results the drawer shows per page; thumbnails are drawn only for the page shown. */
export const RESULTS_PAGE_SIZE = 60;
/** The longest edge of a result thumbnail. */
export const RESULT_THUMBNAIL_EDGE = 320;
/** The least height of the open results drawer, in pixels. It grows with the window. */
export const RESULTS_DRAWER_HEIGHT = 240;

/** A connection stops animating once no item has passed along it for this long. */
export const FLOW_QUIET_MS = 1200;
/** How often a run checks for connections gone quiet. */
export const FLOW_TICK_MS = 250;
/** How often ages shown in the Studio, such as a recovered draft's, are brought up to date. */
export const CLOCK_TICK_MS = 15_000;

/** Refused files a drop on the canvas names before it counts the rest. */
export const REFUSED_NAMED = 3;
