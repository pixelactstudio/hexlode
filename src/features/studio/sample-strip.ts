/**
 * The sample strip's logic: which images of a long list are mounted, stepping the sample image
 * with the arrow keys, and drawing thumbnails one at a time for only the images on screen.
 * Plain TypeScript; `sample-strip-view.tsx` shows it.
 */
import { STRIP_KEEP_THUMBNAILS, STRIP_OVERSCAN } from '#/features/studio/constants'

export interface StripView {
  /** How far the strip is scrolled, in pixels. */
  scroll: number
  /** The visible width of the strip. */
  viewport: number
  /** The width of one image plus the gap after it. */
  itemSize: number
}

/** The images to mount, from `start` up to but not including `end`. */
export function stripWindow({
  scroll,
  viewport,
  itemSize,
  count,
  overscan = STRIP_OVERSCAN,
}: StripView & { count: number; overscan?: number }) {
  const furthest = Math.max(0, count * itemSize - viewport)
  const at = Math.min(Math.max(0, scroll), furthest)
  const first = Math.floor(at / itemSize)
  const last = Math.ceil((at + viewport) / itemSize)
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + overscan) }
}

/** The index of the image a step from the current sample, or null at either end. */
export function steppedSample<T>(files: readonly T[], current: T | null, step: -1 | 1) {
  if (files.length === 0) return null
  const index = current === null ? -1 : files.indexOf(current)
  if (index === -1) return 0
  const next = index + step
  return next >= 0 && next < files.length ? next : null
}

/** The scroll that brings an image fully into view, or null when it is already in view. */
export function scrollToShow(index: number, { scroll, viewport, itemSize }: StripView) {
  const start = index * itemSize
  const end = start + itemSize
  if (start < scroll) return start
  if (end > scroll + viewport) return end - viewport
  return null
}

type Listener = (url: string | null) => void

interface Wanted {
  key: string
  file: Blob
  name: string
}

/**
 * Thumbnails for the strip. `want` asks for an image's thumbnail and calls back with an object
 * URL, or null when it cannot be drawn. One image is drawn at a time, the one most recently asked
 * for first, and an image nobody waits for any more is never drawn. Drawn thumbnails are kept up
 * to `keep`; the oldest one off screen goes first.
 */
export function createStripThumbnails(
  render: (file: Blob, name: string) => Promise<Blob>,
  { keep = STRIP_KEEP_THUMBNAILS }: { keep?: number } = {},
) {
  /** Drawn thumbnails, oldest first. */
  const drawn = new Map<string, string | null>()
  const listeners = new Map<string, Set<Listener>>()
  let queue: Wanted[] = []
  let busy = false
  let disposed = false

  const trim = () => {
    for (const [key, url] of drawn) {
      if (drawn.size <= keep) return
      if (listeners.get(key)?.size) continue
      if (url) URL.revokeObjectURL(url)
      drawn.delete(key)
    }
  }

  const next = () => {
    if (busy || disposed) return
    let wanted = queue.pop()
    while (wanted && (!listeners.get(wanted.key)?.size || drawn.has(wanted.key))) {
      wanted = queue.pop()
    }
    if (!wanted) return
    const { key, file, name } = wanted
    busy = true
    const finish = (url: string | null) => {
      busy = false
      if (disposed) {
        if (url) URL.revokeObjectURL(url)
        return
      }
      drawn.set(key, url)
      for (const listener of listeners.get(key) ?? []) listener(url)
      trim()
      next()
    }
    render(file, name).then(
      (image) => finish(URL.createObjectURL(image)),
      () => finish(null),
    )
  }

  return {
    /** Asks for an image's thumbnail; the returned function says it left the screen. */
    want(key: string, file: Blob, name: string, listener: Listener) {
      let set = listeners.get(key)
      if (!set) {
        set = new Set()
        listeners.set(key, set)
      }
      set.add(listener)
      if (drawn.has(key)) {
        // Seen again: it becomes the newest, so it is the last to go.
        const url = drawn.get(key) ?? null
        drawn.delete(key)
        drawn.set(key, url)
        listener(url)
      } else {
        queue = queue.filter((item) => item.key !== key)
        queue.push({ key, file, name })
        next()
      }
      return () => {
        set.delete(listener)
        if (set.size === 0) listeners.delete(key)
      }
    },
    /** How many thumbnails are kept. */
    size: () => drawn.size,
    dispose() {
      disposed = true
      for (const url of drawn.values()) if (url) URL.revokeObjectURL(url)
      drawn.clear()
      listeners.clear()
      queue = []
    },
  }
}

export type StripThumbnails = ReturnType<typeof createStripThumbnails>
