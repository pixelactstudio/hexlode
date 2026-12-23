import { Token } from "@astryxdesign/core/Token";
import { useEffect, useState } from "react";

import { type Size, splitAt, wheelFactor } from "#/features/studio/viewer-math";
import type { ViewerState, ViewerStore } from "#/features/studio/viewer-store";

/** How far an arrow key moves the split. */
const SPLIT_STEP = 0.05;
/** Squares behind transparent pixels, the same size on screen at every zoom. */
const CHECKERBOARD =
  "bg-surface [background-image:repeating-conic-gradient(var(--color-border)_0_25%,transparent_0_50%)] [background-size:calc(16px/var(--zoom))_calc(16px/var(--zoom))]";

/** Object URLs of what the stage shows: the output, what it is set against, and where they differ. */
export interface StageImages {
  image?: string;
  reference?: string;
  diff?: string;
}

/** The image, zoomed and panned, with the compare split or the diff over it. */
export function ImageStage({
  viewer,
  state,
  shown,
  againstLabel,
  outputLabel = "Output",
  alt = "The sample after this node",
}: {
  viewer: ViewerStore;
  state: ViewerState;
  shown: StageImages;
  againstLabel: string;
  outputLabel?: string;
  alt?: string;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  /** The size of the image last loaded. The browser shows that image until the next one is in. */
  const [size, setSize] = useState<Size | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number } | null>(null);
  const [splitting, setSplitting] = useState(false);
  if (!shown.image && size) setSize(null);

  // Tell the store the image's and the viewport's size, so Fit and the pan limits work.
  useEffect(() => {
    if (!viewport || !size) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      viewer.setFrame(size, { width, height });
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [viewer, viewport, size]);

  // The wheel zooms around the pointer. React's wheel listener is passive, so it cannot stop the
  // page from scrolling; this one can.
  useEffect(() => {
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      viewer.zoomBy(wheelFactor(event.deltaY, event.ctrlKey), {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      });
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", onWheel);
  }, [viewer, viewport]);

  const { zoom, x, y } = state.view;
  const comparing = state.mode === "compare" && shown.reference !== undefined;
  const diffing = state.mode === "diff" && shown.diff !== undefined;
  // Slightly enlarged, small images look better smooth; further in, the pixels are the point.
  const pixelated = zoom > 2 ? "[image-rendering:pixelated]" : "";
  const vp = state.frame?.viewport;
  // Where the split falls on the image, as a share of its width.
  const reveal =
    size && vp
      ? Math.min(
          1,
          Math.max(0, (state.split * vp.width - (vp.width / 2 + x - (size.width * zoom) / 2)) / (size.width * zoom)),
        )
      : state.split;

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- The application role marks a surface whose pointer gestures the page handles; the toolbar zooms and fits from the keyboard.
    <div
      ref={setViewport}
      role="application"
      aria-label="Drag to pan, scroll to zoom, double-click to fit"
      className={`bg-muted relative min-h-0 flex-1 touch-none overflow-hidden select-none ${pan ? "cursor-grabbing" : "cursor-grab"}`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setPan({ x: event.clientX, y: event.clientY });
      }}
      onPointerMove={(event) => {
        if (!pan) return;
        viewer.panBy(event.clientX - pan.x, event.clientY - pan.y);
        setPan({ x: event.clientX, y: event.clientY });
      }}
      onPointerUp={() => setPan(null)}
      onPointerCancel={() => setPan(null)}
      onDoubleClick={() => viewer.fit()}
    >
      {shown.image ? (
        <div
          className={`absolute top-1/2 left-1/2 [transform:translate(-50%,-50%)_translate(var(--x),var(--y))_scale(var(--zoom))] shadow-sm ${diffing ? "" : CHECKERBOARD}`}
          style={
            {
              width: size?.width,
              height: size?.height,
              visibility: size ? "visible" : "hidden",
              "--x": `${x}px`,
              "--y": `${y}px`,
              "--zoom": zoom,
              "--reveal": `${reveal * 100}%`,
            } as React.CSSProperties
          }
        >
          <img
            src={shown.image}
            alt={alt}
            draggable={false}
            className={`absolute inset-0 block h-full w-full ${pixelated} ${diffing ? "opacity-30" : ""} ${comparing ? "[clip-path:inset(0_0_0_var(--reveal))]" : ""}`}
            onLoad={(event) => {
              const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
              setSize((last) => (last?.width === width && last.height === height ? last : { width, height }));
            }}
          />
          {comparing ? (
            <img
              src={shown.reference}
              alt={againstLabel}
              draggable={false}
              className={`absolute inset-0 block h-full w-full object-contain [clip-path:inset(0_calc(100%-var(--reveal))_0_0)] ${pixelated}`}
            />
          ) : null}
          {diffing ? (
            <img
              src={shown.diff}
              alt="Where the pixels changed"
              draggable={false}
              className={`absolute inset-0 block h-full w-full ${pixelated}`}
            />
          ) : null}
        </div>
      ) : null}
      {comparing ? (
        <>
          <span className="pointer-events-none absolute top-3 left-3">
            <Token label={againstLabel} size="sm" />
          </span>
          <span className="pointer-events-none absolute top-3 right-3">
            <Token label={outputLabel} size="sm" />
          </span>
          <div
            role="slider"
            aria-label="Compare split"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(state.split * 100)}
            tabIndex={0}
            className="group absolute inset-y-0 [left:var(--split)] z-10 -ml-3 w-6 cursor-ew-resize touch-none outline-none"
            style={{ "--split": `${state.split * 100}%` } as React.CSSProperties}
            onPointerDown={(event) => {
              event.stopPropagation();
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setSplitting(true);
            }}
            onPointerMove={(event) => {
              const rect = viewport?.getBoundingClientRect();
              if (splitting && rect) viewer.setSplit(splitAt(event.clientX, rect));
            }}
            onPointerUp={() => setSplitting(false)}
            onPointerCancel={() => setSplitting(false)}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") viewer.setSplit(state.split - SPLIT_STEP);
              else if (event.key === "ArrowRight") viewer.setSplit(state.split + SPLIT_STEP);
              else return;
              event.preventDefault();
            }}
          >
            <span className="bg-accent absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 shadow-sm" />
            <span
              className={`border-accent bg-surface absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 shadow-sm transition-transform group-focus-visible:scale-110 ${splitting ? "scale-110" : ""}`}
            >
              <span className="flex gap-0.5">
                <span className="bg-accent h-3 w-0.5 rounded-full" />
                <span className="bg-accent h-3 w-0.5 rounded-full" />
              </span>
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}
