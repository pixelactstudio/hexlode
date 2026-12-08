/**
 * The sample strip's logic: which images of a long list are mounted, stepping the sample image
 * with the arrow keys. Plain TypeScript; `sample-strip-view.tsx` shows it.
 */
import { STRIP_OVERSCAN } from "#/features/studio/constants";

export interface StripView {
  /** How far the strip is scrolled, in pixels. */
  scroll: number;
  /** The visible width of the strip. */
  viewport: number;
  /** The width of one image plus the gap after it. */
  itemSize: number;
}

/** The images to mount, from `start` up to but not including `end`. */
export function stripWindow({
  scroll,
  viewport,
  itemSize,
  count,
  overscan = STRIP_OVERSCAN,
}: StripView & { count: number; overscan?: number }) {
  const furthest = Math.max(0, count * itemSize - viewport);
  const at = Math.min(Math.max(0, scroll), furthest);
  const first = Math.floor(at / itemSize);
  const last = Math.ceil((at + viewport) / itemSize);
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + overscan) };
}

/** The index of the image a step from the current sample, or null at either end. */
export function steppedSample<T>(files: readonly T[], current: T | null, step: -1 | 1) {
  if (files.length === 0) return null;
  const index = current === null ? -1 : files.indexOf(current);
  if (index === -1) return 0;
  const next = index + step;
  return next >= 0 && next < files.length ? next : null;
}

/** The scroll that brings an image fully into view, or null when it is already in view. */
export function scrollToShow(index: number, { scroll, viewport, itemSize }: StripView) {
  const start = index * itemSize;
  const end = start + itemSize;
  if (start < scroll) return start;
  if (end > scroll + viewport) return end - viewport;
  return null;
}
