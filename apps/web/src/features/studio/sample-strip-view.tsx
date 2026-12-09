import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Thumbnail } from "@astryxdesign/core/Thumbnail";
import { useEffect, useRef, useState } from "react";

import type { SourceItem } from "@hexlode/core/engine";
import { createThumbnailer } from "#/features/previews/thumbnailer";
import { createThumbnailWorker } from "#/features/runs/engine-runtime";
import type { RunControllerState } from "#/features/runs/run-controller";
import { STRIP_ITEM_SIZE, STRIP_THUMBNAIL_EDGE } from "#/features/studio/constants";
import { scrollToShow, steppedSample, stripWindow } from "#/features/studio/sample-strip";
import type { PreviewState, StudioSession } from "#/features/studio/studio-session";
import { createThumbnailQueue, type ThumbnailQueue } from "#/features/studio/thumbnail-queue";
import { formatCount } from "#/lib/format";

let thumbnails: ThumbnailQueue<Blob> | undefined;

function stripThumbnails() {
  if (!thumbnails) {
    const thumbnailer = createThumbnailer(createThumbnailWorker, { edge: STRIP_THUMBNAIL_EDGE });
    thumbnails = createThumbnailQueue<Blob>((file, name) => thumbnailer.render(file, name));
  }
  return thumbnails;
}

/** Whether an arrow key belongs to the canvas: not to a field, a dialog, a menu or a node. */
function isForCanvas(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if (document.querySelector("dialog[open]")) return false;
  const target = event.target as HTMLElement | null;
  if (!target || target === document.body) return true;
  const field = "input, textarea, select, [contenteditable=true], [role=slider], [role=menu]";
  if (target.closest(`${field}, [role=listbox], [role=dialog]`)) return false;
  if (target.closest(".react-flow__node, .react-flow__edge")) return false;
  return Boolean(target.closest(".react-flow, [data-sample-strip]"));
}

function StripImage({ source, isSample, onPick }: { source: SourceItem; isSample: boolean; onPick: () => void }) {
  const [drawn, setDrawn] = useState<{ file: Blob; key: string; name: string; url: string | null } | null>(null);
  const { file, key, meta } = source;
  useEffect(() => {
    if (!(file instanceof Blob)) return;
    const name = meta.name;
    return stripThumbnails().want(key, file, name, (url) => setDrawn({ file, key, name, url }));
  }, [file, key, meta.name]);
  // Undefined while this image's thumbnail is drawn, null when it cannot be.
  const url = drawn && drawn.file === file && drawn.key === key && drawn.name === meta.name ? drawn.url : undefined;
  return (
    <span
      className={[
        "absolute top-0 block rounded-md ring-offset-2 ring-offset-surface",
        isSample ? "ring-2 ring-accent" : "",
      ].join(" ")}
      style={{ left: source.index * STRIP_ITEM_SIZE }}
      aria-current={isSample ? "true" : undefined}
    >
      <Thumbnail
        src={url ?? undefined}
        alt={url ? meta.name : undefined}
        label={isSample ? `${meta.name} (sample)` : `Use ${meta.name} as the sample`}
        isLoading={url === undefined}
        onClick={onPick}
      />
    </span>
  );
}

/**
 * The images added to the Studio, along the bottom of the canvas. A click or the arrow keys make
 * one the sample image every node previews; only the images in view are drawn, so thousands stay
 * light.
 */
export function SampleStrip(props: { session: StudioSession; run: RunControllerState; previews: PreviewState }) {
  // Mounted with the first image, so the strip is measured once it is there.
  return props.run.sources.length > 0 ? <StripBody {...props} /> : null;
}

function StripBody({
  session,
  run,
  previews,
}: {
  session: StudioSession;
  run: RunControllerState;
  previews: PreviewState;
}) {
  const { sources } = run;
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ scroll: 0, viewport: 0 });
  const sampleFile = previews.sampleFile;
  const files = sources.map((source) => source.file);
  const sampleIndex = sampleFile ? files.indexOf(sampleFile) : -1;

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setView({ scroll: element.scrollLeft, viewport: element.clientWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The sample stays in view when it changes, by a click, a key or the first image arriving.
  useEffect(() => {
    const element = scroller.current;
    if (!element || sampleIndex < 0) return;
    const scroll = scrollToShow(sampleIndex, {
      scroll: element.scrollLeft,
      viewport: element.clientWidth,
      itemSize: STRIP_ITEM_SIZE,
    });
    if (scroll !== null) element.scrollTo({ left: scroll, behavior: "smooth" });
  }, [sampleIndex]);

  const pick = (index: number) => {
    const file = sources[index]?.file;
    if (file instanceof File && file !== sampleFile) void session.setSample(file);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (!isForCanvas(event)) return;
      const stripFiles = sources.map((source) => source.file);
      const next = steppedSample(stripFiles, sampleFile, event.key === "ArrowLeft" ? -1 : 1);
      if (next === null) return;
      event.preventDefault();
      const file = stripFiles[next];
      if (file instanceof File) void session.setSample(file);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sources, sampleFile, session]);

  const { start, end } = stripWindow({
    ...view,
    itemSize: STRIP_ITEM_SIZE,
    count: sources.length,
  });
  const shown = sources.slice(start, end);

  return (
    <div className="border-border bg-surface border-t" data-sample-strip>
      <HStack gap={3} paddingInline={3} paddingBlock={2} vAlign="center">
        <span className="w-24 shrink-0">
          <VStack gap={0}>
            <Text type="label" weight="semibold">
              Sample
            </Text>
            <Text type="supporting" hasTabularNumbers maxLines={1}>
              {sampleIndex >= 0
                ? `${formatCount(sampleIndex + 1)} of ${formatCount(sources.length)}`
                : `${formatCount(sources.length)} image${sources.length === 1 ? "" : "s"}`}
            </Text>
          </VStack>
        </span>
        <div
          ref={scroller}
          className="min-w-0 flex-1 [scrollbar-width:thin] overflow-x-auto overflow-y-hidden p-1"
          onScroll={(event) => {
            const element = event.currentTarget;
            setView({ scroll: element.scrollLeft, viewport: element.clientWidth });
          }}
        >
          <div className="relative h-16" style={{ width: sources.length * STRIP_ITEM_SIZE }}>
            {shown.map((source) => (
              <StripImage
                key={source.key}
                source={source}
                isSample={source.file === sampleFile}
                onPick={() => pick(source.index)}
              />
            ))}
          </div>
        </div>
      </HStack>
    </div>
  );
}
