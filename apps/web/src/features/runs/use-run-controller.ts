import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { imageTray } from "#/features/image-input/tray";
import type { RunController } from "#/features/runs/run-controller";

/** Subscribes to a run controller, rendering at most once per animation frame. */
export function useRunState(controller: RunController) {
  const frame = useRef<number | null>(null);
  const subscribe = (notify: () => void) =>
    controller.subscribe(() => {
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        notify();
      });
    });
  return useSyncExternalStore(subscribe, controller.getState, controller.getState);
}

/** A controller that lives as long as the component. */
export function useController<T extends { dispose: () => void }>(create: () => T) {
  const [value] = useState(create);
  useEffect(() => () => value.dispose(), [value]);
  return value;
}

/** Starts a page with the images from the page before, and leaves its own for the next one. */
export function useImageTray(controller: RunController) {
  useEffect(() => {
    const waiting = imageTray.get();
    if (waiting.length > 0 && controller.getState().files.length === 0)
      void controller.addFiles([...waiting], { carried: true });
    return () => imageTray.set(controller.getState().files);
  }, [controller]);
}
