/**
 * The images someone is working on, so they follow from the home page into a tool and from one
 * tool to the next. It holds the browser's file references while the tab is open: nothing is read,
 * copied or stored, and a reload empties it. Plain TypeScript; pages subscribe.
 */
import type { LocalInputFile } from "#/features/image-input/folder";

/** Whether two inputs are the same file: a file picked twice comes as two File objects. */
export function sameFile(a: LocalInputFile, b: LocalInputFile) {
  return (
    a.relativePath === b.relativePath && a.file.size === b.file.size && a.file.lastModified === b.file.lastModified
  );
}

export function createImageTray() {
  let images: readonly LocalInputFile[] = [];
  const listeners = new Set<() => void>();
  const set = (next: readonly LocalInputFile[]) => {
    if (next.length === 0 && images.length === 0) return;
    images = next;
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => images,
    set,
    /** Adds images, leaving out those already in the tray. */
    add(more: readonly LocalInputFile[]) {
      const fresh = more.filter((image) => !images.some((held) => sameFile(held, image)));
      if (fresh.length > 0) set([...images, ...fresh]);
    },
    clear: () => set([]),
  };
}

/** The one tray of this tab. */
export const imageTray = createImageTray();
