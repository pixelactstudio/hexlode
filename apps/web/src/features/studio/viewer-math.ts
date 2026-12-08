/**
 * Zoom and pan for the Viewer. A view is a zoom and the offset of the image centre from the
 * viewport centre, in screen pixels.
 */
import {
  VIEWER_MAX_ZOOM,
  VIEWER_MIN_ZOOM,
  VIEWER_PINCH_SPEED,
  VIEWER_WHEEL_SPEED,
  VIEWER_ZOOM_LEVELS,
} from "#/features/studio/constants";

export interface Size {
  width: number;
  height: number;
}

export interface View {
  zoom: number;
  x: number;
  y: number;
}

export function clampZoom(zoom: number) {
  return Math.min(VIEWER_MAX_ZOOM, Math.max(VIEWER_MIN_ZOOM, zoom));
}

/** The zoom that shows the whole image inside the viewport with `margin` pixels around it. */
export function fitZoom(image: Size, viewport: Size, margin: number) {
  const width = Math.max(1, viewport.width - margin * 2);
  const height = Math.max(1, viewport.height - margin * 2);
  return clampZoom(Math.min(width / image.width, height / image.height));
}

/** Zooms by `factor`, keeping the image point under `point` (from the viewport centre) still. */
export function zoomAround(view: View, factor: number, point: { x: number; y: number }): View {
  const zoom = clampZoom(view.zoom * factor);
  if (zoom === view.zoom) return view;
  const scale = zoom / view.zoom;
  return {
    zoom,
    x: point.x - (point.x - view.x) * scale,
    y: point.y - (point.y - view.y) * scale,
  };
}

/** The next round zoom level in `direction`: 1 for in, −1 for out. */
export function stepZoom(zoom: number, direction: 1 | -1) {
  const levels: readonly number[] = VIEWER_ZOOM_LEVELS;
  const next =
    direction > 0
      ? levels.find((level) => level > zoom + 1e-9)
      : [...levels].reverse().find((level) => level < zoom - 1e-9);
  return next ?? clampZoom(zoom);
}

/** The zoom factor of one wheel event. A trackpad pinch arrives as a wheel with Ctrl held. */
export function wheelFactor(deltaY: number, isPinch: boolean) {
  return Math.exp(-deltaY * (isPinch ? VIEWER_PINCH_SPEED : VIEWER_WHEEL_SPEED));
}

/** Limits the offset so at least `keep` pixels of the image stay inside the viewport. */
export function keepInView(view: View, image: Size, viewport: Size, keep: number): View {
  const limitX = Math.max(0, (image.width * view.zoom + viewport.width) / 2 - keep);
  const limitY = Math.max(0, (image.height * view.zoom + viewport.height) / 2 - keep);
  const x = Math.min(limitX, Math.max(-limitX, view.x));
  const y = Math.min(limitY, Math.max(-limitY, view.y));
  return x === view.x && y === view.y ? view : { ...view, x, y };
}

/** "100%", "12%", or "5.4%" below 10%. */
export function formatZoom(zoom: number) {
  const percent = zoom * 100;
  return percent < 10 ? `${Number(percent.toFixed(1))}%` : `${Math.round(percent)}%`;
}

/** The split position under the pointer, as a share of the viewport width. */
export function splitAt(clientX: number, rect: { left: number; width: number }) {
  if (rect.width <= 0) return 0.5;
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
}
