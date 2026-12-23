/** The live preview follows a change after this long; changes in between join it. */
export const PREVIEW_DELAY_MS = 80;
/** A preview expected to take longer than this works on a smaller copy of the image. */
export const RENDER_BUDGET_MS = 2000;
/** The longest edges a smaller copy can have, largest first. */
export const COPY_EDGES = [4096, 3072, 2048, 1440, 1024, 720] as const;
/** A page of a PDF is drawn no larger than this, and its file size is not shown. */
export const PAGE_EDGE = 1440;
/** Two shapes this close, as a share, count as the same: rounding moves an edge by a pixel. */
export const SHAPE_TOLERANCE = 0.01;
/** Files of one image read back after a run while looking for the first the page can show. */
export const MAX_SAVED_TRIED = 10;

/** One image of the filmstrip plus the gap after it, in pixels. */
export const TILE_SIZE = 88;
/** The longest edge of a filmstrip thumbnail: twice its shown size, for sharp dense screens. */
export const TILE_THUMBNAIL_EDGE = 128;
