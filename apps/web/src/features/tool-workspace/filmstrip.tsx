import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Thumbnail } from "@astryxdesign/core/Thumbnail";
import { Download, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { SourceItem } from "@hexlode/core/engine";
import { createThumbnailer } from "#/features/previews/thumbnailer";
import { createThumbnailWorker } from "#/features/runs/engine-runtime";
import { AddImages } from "#/features/runs/file-drop";
import { RESULT_STATUS } from "#/features/runs/result-status";
import {
  downloadResult,
  type RunController,
  type RunControllerState,
  type Surface,
} from "#/features/runs/run-controller";
import type { ResultRow } from "#/features/runs/run-results";
import { scrollToShow, steppedSample, stripWindow } from "#/features/studio/sample-strip";
import { createThumbnailQueue, type ThumbnailQueue } from "#/features/studio/thumbnail-queue";
import { TILE_SIZE, TILE_THUMBNAIL_EDGE } from "#/features/tool-workspace/constants";
import { formatBytes, formatChange, formatCount } from "#/lib/format";

let queue: ThumbnailQueue<Blob> | undefined;

/** Draws one thumbnail at a time, only for images in view, so hundreds stay light. */
function thumbnails() {
  if (!queue) {
    const thumbnailer = createThumbnailer(createThumbnailWorker, { edge: TILE_THUMBNAIL_EDGE });
    queue = createThumbnailQueue<Blob>((file, name) => thumbnailer.render(file, name));
  }
  return queue;
}

/** The line under a thumbnail: the file's size, or how the run went for it. */
function TileNote({ source, result, page }: { source: SourceItem; result: ResultRow | undefined; page?: number }) {
  if (result?.status === "done" && result.before !== null && result.after !== null) {
    return (
      <span className={result.after <= result.before ? "text-green-vivid" : "text-orange-vivid"}>
        <Text type="supporting" color="inherit" weight="semibold" hasTabularNumbers>
          {formatChange(result.before, result.after)}
        </Text>
      </span>
    );
  }
  if (result) {
    const { dot, label } = RESULT_STATUS[result.status];
    return (
      <span className="flex items-center gap-1">
        <StatusDot variant={dot} label={label} isPulsing={result.status === "running"} />
        <Text type="supporting">{label}</Text>
      </span>
    );
  }
  return (
    <Text type="supporting" hasTabularNumbers maxLines={1}>
      {page === undefined ? formatBytes(source.meta.size ?? 0) : `Page ${formatCount(page)}`}
    </Text>
  );
}

function Tile({
  source,
  isSelected,
  result,
  page,
  onSelect,
  onRemove,
  onDownload,
}: {
  source: SourceItem;
  isSelected: boolean;
  result: ResultRow | undefined;
  page?: number;
  onSelect: () => void;
  onRemove?: () => void;
  onDownload?: () => void;
}) {
  const [drawn, setDrawn] = useState<{ file: Blob; url: string | null } | null>(null);
  const { file, key } = source;
  const { name } = source.meta;
  useEffect(() => {
    if (!file) return;
    return thumbnails().want(key, file, name, (url) => setDrawn({ file, url }));
  }, [file, key, name]);
  const url = drawn && drawn.file === file ? drawn.url : null;
  return (
    <div
      className="absolute top-1.5 flex w-20 flex-col items-center gap-1.5"
      style={{ left: source.index * TILE_SIZE }}
      aria-current={isSelected ? "true" : undefined}
    >
      <span className={`ring-offset-card flex rounded-md ring-offset-2 ${isSelected ? "ring-accent ring-2" : ""}`}>
        <Thumbnail src={url ?? undefined} label={name} onClick={onSelect} onRemove={onRemove} />
      </span>
      <span className="flex h-7 max-w-full items-center justify-center gap-0.5">
        <TileNote source={source} result={result} page={page} />
        {onDownload ? (
          <IconButton
            label={`Download ${name}`}
            tooltip="Download"
            icon={<Download size={14} />}
            variant="ghost"
            size="sm"
            onClick={onDownload}
          />
        ) : null}
      </span>
    </div>
  );
}

/**
 * The images of a tool page under the stage. A click or the arrow keys choose the one on the
 * stage. After a run each shows what it saved and offers its own file. Refused files follow with
 * the reason.
 */
export function Filmstrip({
  controller,
  state,
  rows,
  selectedKey,
  onSelect,
  outputNodeId,
  surface,
  hasPages,
}: {
  controller: RunController;
  state: RunControllerState;
  /** How the last run went, by image. */
  rows: ReadonlyMap<string, ResultRow>;
  selectedKey: string | undefined;
  onSelect: (key: string) => void;
  outputNodeId: string;
  surface: Surface;
  /** The images become the pages of one file, in this order. */
  hasPages: boolean;
}) {
  const { sources, running, stats } = state;
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ scroll: 0, viewport: 0 });
  const selected = sources.findIndex((source) => source.key === selectedKey);
  const delivery = stats.deliveries[outputNodeId];
  const bytes = sources.reduce((sum, source) => sum + (source.meta.size ?? 0), 0);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setView({ scroll: element.scrollLeft, viewport: element.clientWidth });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The chosen image stays in view, and keeps the focus when the arrow keys chose it.
  useEffect(() => {
    const element = scroller.current;
    if (!element || selected < 0) return;
    const scroll = scrollToShow(selected, {
      scroll: element.scrollLeft,
      viewport: element.clientWidth,
      itemSize: TILE_SIZE,
    });
    if (scroll !== null) element.scrollTo({ left: scroll });
    if (element.contains(document.activeElement)) {
      element.querySelector<HTMLElement>("[aria-current=true] button")?.focus({ preventScroll: true });
    }
  }, [selected]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const keys = sources.map((source) => source.key);
      const next = steppedSample(keys, selectedKey ?? null, event.key === "ArrowLeft" ? -1 : 1);
      event.preventDefault();
      if (next !== null) onSelect(keys[next]);
    };
    element.addEventListener("keydown", onKey);
    return () => element.removeEventListener("keydown", onKey);
  }, [sources, selectedKey, onSelect]);

  const remove = (index: number) => {
    const source = sources[index];
    // The next image takes its place on the stage, or the one before it at the end.
    const neighbour = sources[index + 1] ?? sources[index - 1];
    if (source.key === selectedKey && neighbour) onSelect(neighbour.key);
    void controller.removeFile(source.meta.name);
  };

  const { start, end } = stripWindow({ ...view, itemSize: TILE_SIZE, count: sources.length });
  return (
    <section aria-label="Images" className="border-border flex flex-col gap-1 border-t px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Text type="supporting" hasTabularNumbers>
          {`${formatCount(sources.length)} image${sources.length === 1 ? "" : "s"} · ${formatBytes(bytes)}`}
        </Text>
        <div className="flex items-center gap-1">
          <Button
            label="Remove all"
            size="sm"
            variant="ghost"
            onClick={() => void controller.clearFiles()}
            isDisabled={running}
          />
          <AddImages onFiles={(files) => void controller.addFiles(files)} isDisabled={running} />
        </div>
      </div>
      <div
        ref={scroller}
        className="[scrollbar-width:thin] overflow-x-auto overflow-y-hidden"
        onScroll={(event) => {
          const element = event.currentTarget;
          setView({ scroll: element.scrollLeft, viewport: element.clientWidth });
        }}
      >
        <div className="relative h-28" style={{ width: sources.length * TILE_SIZE }}>
          {sources.slice(start, end).map((source) => {
            // An image that made several files, or shares one, is downloaded with the rest.
            const places = stats.sources[source.key]?.files?.[outputNodeId] ?? [];
            const canDownload = delivery?.archive !== undefined && places.length === 1;
            return (
              <Tile
                key={source.key}
                source={source}
                isSelected={source.key === selectedKey}
                result={rows.get(source.key)}
                page={hasPages ? source.index + 1 : undefined}
                onSelect={() => onSelect(source.key)}
                onRemove={running ? undefined : () => remove(source.index)}
                onDownload={canDownload ? () => void downloadResult(delivery, places[0], surface) : undefined}
              />
            );
          })}
        </div>
      </div>
      <RefusedFiles controller={controller} state={state} />
    </section>
  );
}

/** The files a tool cannot take, each with the reason. */
export function RefusedFiles({ controller, state }: { controller: RunController; state: RunControllerState }) {
  const { refused, running } = state;
  if (refused.length === 0) return null;
  return (
    <ul aria-label="Refused files" className="m-0 flex max-h-24 list-none flex-col gap-1 overflow-y-auto p-0">
      {refused.map((file) => (
        <li key={file.name} className="flex items-center gap-2">
          <StatusDot variant="error" label="Refused" />
          <span className="min-w-0 flex-1">
            <Text type="supporting">
              <span className="text-primary">{file.name}</span>
              {` · ${file.reason}`}
            </Text>
          </span>
          <IconButton
            label={`Remove ${file.name}`}
            tooltip="Remove"
            icon={<X size={14} />}
            variant="ghost"
            size="sm"
            onClick={() => void controller.removeFile(file.name)}
            isDisabled={running}
          />
        </li>
      ))}
    </ul>
  );
}
