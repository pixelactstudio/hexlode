import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Lightbox } from "@astryxdesign/core/Lightbox";
import { List, ListItem } from "@astryxdesign/core/List";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Thumbnail } from "@astryxdesign/core/Thumbnail";
import { Download, X } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { SourceItem } from "@hexlode/core/engine";
import { FORMAT_NAMES } from "@hexlode/core/images";
import { createThumbnailer, type Thumbnailer } from "#/features/previews/thumbnailer";
import { createThumbnailWorker } from "#/features/runs/engine-runtime";
import {
  downloadResult,
  type RunController,
  type RunControllerState,
  type Surface,
} from "#/features/runs/run-controller";
import { RESULT_STATUS } from "#/features/runs/result-status";
import { type ResultRow, resultRows } from "#/features/runs/run-results";
import { formatBytes, formatChange, formatCount } from "#/lib/format";

/** Rows shown before "Show all"; thumbnails decode the full image, so long lists stay short. */
const VISIBLE_ROWS = 8;
/** Formats every current browser can show in an image element. A worker draws the others. */
const BROWSER_FORMATS = new Set(["jpeg", "png", "webp", "avif"]);
/** Drawn previews kept while the page is open, so a list that changes does not draw again. */
const MAX_DRAWN = 64;

let thumbnailer: Thumbnailer | undefined;
const drawn = new Map<string, Promise<Blob>>();

/** A preview drawn by a worker, for a file the browser cannot show, such as HEIC. */
function drawnPreview(key: string, file: Blob, name: string) {
  let preview = drawn.get(key);
  if (!preview) {
    thumbnailer ??= createThumbnailer(createThumbnailWorker);
    preview = thumbnailer.render(file, name);
    drawn.set(key, preview);
    const oldest = drawn.keys().next().value;
    if (drawn.size > MAX_DRAWN && oldest !== undefined) drawn.delete(oldest);
  }
  return preview;
}

function formatName(format: string | undefined) {
  return FORMAT_NAMES[format as keyof typeof FORMAT_NAMES] ?? format ?? "";
}

type ObjectUrls = ReadonlyMap<string, string | null>;

const NO_URLS: ObjectUrls = new Map();

/**
 * Object URLs for a list of files: the file itself when the browser can show it, otherwise a drawn
 * preview once it is ready. `null` means it cannot be drawn. `show` replaces the list and returns
 * the function that releases its URLs.
 */
function createObjectUrls() {
  let urls: ObjectUrls = NO_URLS;
  const listeners = new Set<() => void>();
  const publish = (next: ObjectUrls) => {
    urls = next;
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => urls,
    show(sources: SourceItem[]) {
      let current = true;
      const created: string[] = [];
      const next = new Map<string, string | null>();
      for (const source of sources) {
        if (source.file instanceof File && BROWSER_FORMATS.has(String(source.meta.format))) {
          const url = URL.createObjectURL(source.file);
          created.push(url);
          next.set(source.key, url);
        }
      }
      publish(next);
      for (const source of sources) {
        const { file, key, meta } = source;
        if (!(file instanceof Blob) || next.has(key)) continue;
        drawnPreview(key, file, meta.name).then(
          (image) => {
            if (!current) return;
            const url = URL.createObjectURL(image);
            created.push(url);
            publish(new Map(urls).set(key, url));
          },
          () => {
            if (current) publish(new Map(urls).set(key, null));
          },
        );
      }
      return () => {
        current = false;
        for (const url of created) URL.revokeObjectURL(url);
      };
    },
  };
}

/** Object URLs for the files shown, released when they leave the list. */
function useObjectUrls(sources: SourceItem[]) {
  const [objectUrls] = useState(createObjectUrls);
  const urls = useSyncExternalStore(objectUrls.subscribe, objectUrls.get, () => NO_URLS);
  useEffect(() => objectUrls.show(sources), [objectUrls, sources]);
  return urls;
}

function thumbnailLabel(url: string | null | undefined, name: string, format: string | undefined) {
  if (url) return `Preview ${name}`;
  if (url === undefined) return `Drawing a preview of ${name}`;
  return `${formatName(format)} has no preview here`;
}

/** How many images a run has and their size, with a button that removes them all. */
export function SourceSummary({ controller, state }: { controller: RunController; state: RunControllerState }) {
  const { sources, refused, running } = state;
  if (sources.length + refused.length === 0) return null;
  const bytes = sources.reduce((sum, source) => sum + (source.meta.size ?? 0), 0);
  return (
    <HStack gap={2} vAlign="center" hAlign="between">
      <Text type="supporting" hasTabularNumbers>
        {`${formatCount(sources.length)} image${sources.length === 1 ? "" : "s"} · ${formatBytes(bytes)}${
          refused.length > 0 ? ` · ${formatCount(refused.length)} refused` : ""
        }`}
      </Text>
      <Button
        label="Remove all"
        size="sm"
        variant="ghost"
        onClick={() => void controller.clearFiles()}
        isDisabled={running}
      />
    </HStack>
  );
}

/** An image's facts before a run, or what the run made of it. */
function describeSource(source: SourceItem, result: ResultRow | undefined, savedAs: string | undefined) {
  const { width, height, format, size, name } = source.meta;
  if (result?.status === "failed" || result?.status === "skipped") {
    return result.detail || (result.status === "failed" ? "The image failed." : "The pipeline left this image out.");
  }
  if (result?.status === "done" && result.after !== null) {
    return [
      size === undefined ? formatBytes(result.after) : `${formatBytes(size)} → ${formatBytes(result.after)}`,
      savedAs && savedAs !== name ? savedAs : null,
      result.detail || null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return [
    formatName(format),
    width && height ? `${width} × ${height}` : null,
    size !== undefined ? formatBytes(size) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** How a run went for one image: its change in size, or a word for its state. */
function ResultMark({ result }: { result: ResultRow }) {
  if (result.status === "done" && result.before !== null && result.after !== null) {
    return (
      <Badge
        variant={result.after <= result.before ? "success" : "warning"}
        label={formatChange(result.before, result.after)}
      />
    );
  }
  const { dot, label } = RESULT_STATUS[result.status];
  return (
    <HStack gap={1.5} vAlign="center">
      <StatusDot variant={dot} label={label} isPulsing={result.status === "running"} />
      <Text type="supporting">{label}</Text>
    </HStack>
  );
}

/**
 * The images added to a run: a thumbnail, the size and format of each, a full-size preview on
 * click, and a remove button per image. Refused files are listed with the reason. Given the Output
 * node to report on, each image also shows how the run went and offers its own file.
 */
export function SourceList({
  controller,
  state,
  results,
}: {
  controller: RunController;
  state: RunControllerState;
  results?: { outputNodeId: string; surface: Surface };
}) {
  const { sources, refused, running, stats } = state;
  const delivery = results ? stats.deliveries[results.outputNodeId] : undefined;
  const rows = new Map(results && stats.status !== "idle" ? resultRows(state).map((row) => [row.id, row]) : []);
  const [showAll, setShowAll] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const total = sources.length + refused.length;
  const visible = useMemo(() => (showAll ? sources : sources.slice(0, VISIBLE_ROWS)), [sources, showAll]);
  const urls = useObjectUrls(visible);
  const viewable = visible.filter((source) => urls.get(source.key));

  if (total === 0) return null;
  const hidden = sources.length - visible.length;
  const refusedRows = showAll ? refused : refused.slice(0, Math.max(0, VISIBLE_ROWS - visible.length));

  return (
    <VStack gap={2}>
      <List density="compact" hasDividers>
        {visible.map((source) => {
          const url = urls.get(source.key);
          const { format, name } = source.meta;
          const result = rows.get(source.key);
          // An image that made several files, or shares one, is downloaded with the rest.
          const places = results ? (stats.sources[source.key]?.files?.[results.outputNodeId] ?? []) : [];
          const place = delivery?.archive && places.length === 1 ? places[0] : undefined;
          return (
            <ListItem
              key={source.key}
              label={name}
              description={describeSource(
                source,
                result,
                place === undefined ? undefined : delivery?.files[place]?.name,
              )}
              startContent={
                <Thumbnail
                  src={url ?? undefined}
                  alt={url ? name : undefined}
                  label={thumbnailLabel(url, name, format)}
                  onClick={url ? () => setPreview(viewable.indexOf(source)) : undefined}
                />
              }
              endContent={
                <HStack gap={1} vAlign="center">
                  {result ? <ResultMark result={result} /> : null}
                  {results && delivery && place !== undefined ? (
                    <IconButton
                      label={`Download ${name}`}
                      tooltip="Download"
                      icon={<Download size={16} />}
                      variant="ghost"
                      size="sm"
                      onClick={() => void downloadResult(delivery, place, results.surface)}
                    />
                  ) : null}
                  {/* A phone has room for one button beside a result, and Download is the one to keep. */}
                  <span className={place === undefined ? "flex" : "hidden sm:flex"}>
                    <IconButton
                      label={`Remove ${name}`}
                      tooltip="Remove"
                      icon={<X size={16} />}
                      variant="ghost"
                      size="sm"
                      onClick={() => void controller.removeFile(name)}
                      isDisabled={running}
                    />
                  </span>
                </HStack>
              }
            />
          );
        })}
        {refusedRows.map((file) => (
          <ListItem
            key={`refused:${file.name}`}
            label={file.name}
            description={file.reason}
            startContent={<StatusDot variant="error" label="Refused" />}
            endContent={
              <IconButton
                label={`Remove ${file.name}`}
                tooltip="Remove"
                icon={<X size={16} />}
                variant="ghost"
                size="sm"
                onClick={() => void controller.removeFile(file.name)}
                isDisabled={running}
              />
            }
          />
        ))}
      </List>
      {hidden > 0 || refusedRows.length < refused.length ? (
        <HStack>
          <Button
            label={showAll ? "Show fewer" : `Show all ${formatCount(total)}`}
            size="sm"
            variant="ghost"
            onClick={() => setShowAll((current) => !current)}
          />
        </HStack>
      ) : null}
      {preview !== null && viewable[preview] ? (
        <Lightbox
          isOpen
          onOpenChange={(open) => {
            if (!open) setPreview(null);
          }}
          media={viewable.map((source) => ({
            src: urls.get(source.key) as string,
            alt: source.meta.name,
            caption: source.meta.name,
          }))}
          index={preview}
          onIndexChange={setPreview}
          hasZoom
        />
      ) : null}
    </VStack>
  );
}
