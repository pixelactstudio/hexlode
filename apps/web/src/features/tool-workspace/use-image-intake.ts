import { useEffect, useState } from "react";

import type { RunController } from "#/features/runs/run-controller";
import { namePasted } from "#/features/tool-workspace/pasted-files";

/**
 * Adds images dropped anywhere on the page or pasted into it. Returns whether files are being
 * dragged over it. A drop area on the page keeps the drops made on it.
 */
export function useImageIntake(controller: RunController, isDisabled: boolean) {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      // Without this the browser would leave the page to open the file.
      event.preventDefault();
      setDragging(!isDisabled);
    };
    const onDragLeave = (event: DragEvent) => {
      // Leaving for nothing means leaving the window.
      if (event.relatedTarget === null) setDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      if (isDisabled) return;
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) void controller.addFiles(files.map((file) => ({ file, relativePath: file.name })));
    };
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0 || isDisabled) return;
      event.preventDefault();
      const taken = controller.getState().files.map((file) => file.relativePath);
      void controller.addFiles(namePasted(files, taken));
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [controller, isDisabled]);
  return dragging;
}
