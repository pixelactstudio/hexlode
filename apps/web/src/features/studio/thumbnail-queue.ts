/**
 * Draws thumbnails for long lists, such as the sample strip and the results drawer: one at a
 * time, only for images still on screen. Plain TypeScript.
 */
import { STRIP_KEEP_THUMBNAILS } from "#/features/studio/constants";

type Listener = (url: string | null) => void;

interface Wanted<T> {
  key: string;
  input: T;
  name: string;
}

/**
 * Thumbnails for lists of images. `want` asks for an image's thumbnail and calls back with an
 * object URL, or null when it cannot be drawn. One image is drawn at a time, by default the one
 * most recently asked for, and an image nobody waits for any more is never drawn. Drawn
 * thumbnails are kept up to `keep`; the oldest one off screen goes first.
 */
export function createThumbnailQueue<T>(
  render: (input: T, name: string) => Promise<Blob>,
  {
    keep = STRIP_KEEP_THUMBNAILS,
    first = "newest",
  }: {
    keep?: number;
    /** Which waiting image is drawn next: the one asked for last, as when scrolling, or first. */
    first?: "newest" | "oldest";
  } = {},
) {
  /** Drawn thumbnails, oldest first. */
  const drawn = new Map<string, string | null>();
  const listeners = new Map<string, Set<Listener>>();
  let queue: Wanted<T>[] = [];
  let busy = false;
  let disposed = false;

  const trim = () => {
    for (const [key, url] of drawn) {
      if (drawn.size <= keep) return;
      if (listeners.get(key)?.size) continue;
      if (url) URL.revokeObjectURL(url);
      drawn.delete(key);
    }
  };

  /** Removes and returns the waiting image to draw next. */
  const take = () => (first === "newest" ? queue.pop() : queue.shift());

  const next = () => {
    if (busy || disposed) return;
    let wanted = take();
    while (wanted && (!listeners.get(wanted.key)?.size || drawn.has(wanted.key))) {
      wanted = take();
    }
    if (!wanted) return;
    const { key, input, name } = wanted;
    busy = true;
    const finish = (url: string | null) => {
      busy = false;
      if (disposed) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      drawn.set(key, url);
      for (const listener of listeners.get(key) ?? []) listener(url);
      trim();
      next();
    };
    render(input, name).then(
      (image) => finish(URL.createObjectURL(image)),
      () => finish(null),
    );
  };

  return {
    /** Asks for an image's thumbnail; the returned function says it left the screen. */
    want(key: string, input: T, name: string, listener: Listener) {
      let set = listeners.get(key);
      if (!set) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(listener);
      if (drawn.has(key)) {
        // Seen again: it becomes the newest, so it is the last to go.
        const url = drawn.get(key) ?? null;
        drawn.delete(key);
        drawn.set(key, url);
        listener(url);
      } else {
        queue = queue.filter((item) => item.key !== key);
        queue.push({ key, input, name });
        next();
      }
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(key);
      };
    },
    /** How many thumbnails are kept. */
    size: () => drawn.size,
    dispose() {
      disposed = true;
      for (const url of drawn.values()) if (url) URL.revokeObjectURL(url);
      drawn.clear();
      listeners.clear();
      queue = [];
    },
  };
}

export type ThumbnailQueue<T> = ReturnType<typeof createThumbnailQueue<T>>;
