import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { ChevronLeft, ChevronRight, Download, Minus, Plus } from "lucide-react";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import type { Delivery, SourceItem } from "@hexlode/core/engine";
import { createThumbnailer, type Thumbnailer } from "#/features/previews/thumbnailer";
import { deliveryFile } from "#/features/runs/delivery-files";
import { createThumbnailWorker } from "#/features/runs/engine-runtime";
import { downloadResult } from "#/features/runs/run-controller";
import type { OutputResult } from "#/features/runs/run-results";
import { VIEWER_DEFAULT_HEIGHT } from "#/features/studio/constants";
import { ImageStage } from "#/features/studio/image-stage";
import { fileKind, headerSize, sameShape, viewedResult } from "#/features/studio/results-view";
import { formatZoom, type Size } from "#/features/studio/viewer-math";
import { createViewerStore } from "#/features/studio/viewer-store";
import { formatBytes, formatChange } from "#/lib/format";

/** The longest edge of the drawing made of a file the browser cannot show itself. */
const DRAWN_EDGE = 4096;

type Side = "before" | "after" | "split";

/** One file of the delivery: undefined while it is read, null when it cannot be. */
function useDeliveryFile(delivery: Delivery, place: number) {
  const [read, setRead] = useState<{ delivery: Delivery; place: number; file: Blob | null } | null>(null);
  useEffect(() => {
    let current = true;
    const done = (file: Blob | null) => {
      if (current) setRead({ delivery, place, file });
    };
    deliveryFile(delivery, place).then(
      (file) => done(file ?? null),
      () => done(null),
    );
    return () => {
      current = false;
    };
  }, [delivery, place]);
  return read?.delivery === delivery && read.place === place ? read.file : undefined;
}

interface ShownImage {
  file: Blob;
  /** Null when the file cannot be drawn. */
  url: string | null;
  /** The shape of what is on screen. */
  shape?: Size;
  /** The file's own pixel size; a drawing may be smaller. */
  size?: Size;
}

/**
 * An object URL an image element can show for a file: the file itself, or a PNG a worker drew.
 * Released when the file changes or the viewer closes. `format` ends in the format's extension.
 */
function useShownImage(file: Blob | undefined, name: string, format: string, painter: Thumbnailer) {
  const [shown, setShown] = useState<ShownImage | null>(null);
  useEffect(() => {
    const { view, type } = fileKind(format);
    if (!file || view === "none") return;
    let current = true;
    let url: string | undefined;
    const show = async () => {
      const image = view === "drawn" ? await painter.render(file, name) : file.slice(0, file.size, type);
      const stated = view === "drawn" ? await headerSize(file) : undefined;
      if (!current) return;
      url = URL.createObjectURL(image);
      const probe = new Image();
      probe.src = url;
      await probe.decode();
      const shape = { width: probe.naturalWidth, height: probe.naturalHeight };
      if (current) setShown({ file, url, shape, size: stated ?? shape });
    };
    show().catch(() => {
      if (current) setShown({ file, url: null });
    });
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, name, format, painter]);
  return file && shown?.file === file ? shown : undefined;
}

/** A source's shape as a browser shows it: EXIF orientations 5 to 8 turn it on its side. */
function uprightShape(source: SourceItem | undefined): Size | undefined {
  const { width, height, orientation = 1 } = source?.meta ?? {};
  if (!width || !height) return undefined;
  return orientation >= 5 ? { width: height, height: width } : { width, height };
}

/** A line in the middle of the viewer, for when there is no image to show. */
function Message({ children }: { children: string }) {
  return (
    <span className="bg-muted flex min-h-0 flex-1 items-center justify-center px-6 text-center">
      <Text type="supporting">{children}</Text>
    </span>
  );
}

function ResultPanel({
  viewed,
  delivery,
  sources,
  onOpen,
}: {
  viewed: NonNullable<ReturnType<typeof viewedResult>>;
  delivery: Delivery;
  sources: SourceItem[];
  onOpen: (id: string | null) => void;
}) {
  const { result, position, total, previous, next } = viewed;
  const place = result.place ?? -1;
  const [viewer] = useState(() => createViewerStore({ open: true, height: VIEWER_DEFAULT_HEIGHT }, () => {}));
  const state = useSyncExternalStore(viewer.subscribe, viewer.getState, viewer.getState);
  const [painter] = useState(() => createThumbnailer(createThumbnailWorker, { edge: DRAWN_EDGE }));
  useEffect(() => () => painter.dispose(), [painter]);
  const [chosen, setChosen] = useState<Side>("after");

  const kind = fileKind(result.name);
  const source = sources.find((candidate) => candidate.key === result.sourceKey);
  const file = useDeliveryFile(delivery, place);
  const after = useShownImage(file ?? undefined, result.name, result.name, painter);
  // The source is only read once it is asked for.
  const before = useShownImage(
    chosen === "after" ? undefined : source?.file,
    source?.meta.name ?? "",
    `.${source?.meta.format}`,
    painter,
  );
  const sourceShape = uprightShape(source);
  const canSplit = Boolean(after?.shape && sourceShape && sameShape(after.shape, sourceShape));
  const side: Side = !source?.file || (chosen === "split" && !canSplit) ? "after" : chosen;

  const go = (id: string | null) => {
    if (!id) return;
    viewer.fit();
    onOpen(id);
  };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    // The split slider and the switch use the arrow keys themselves.
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft") go(previous);
    else if (event.key === "ArrowRight") go(next);
    else if (event.key === "0") viewer.fit();
    else if (event.key === "1") viewer.actualSize();
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const bytes = result.after ?? 0;
  const facts = [
    kind.label,
    after?.size ? `${after.size.width} × ${after.size.height}` : null,
    result.before
      ? `${formatBytes(bytes)}, ${formatChange(result.before, bytes)} from ${formatBytes(result.before)}`
      : formatBytes(bytes),
  ]
    .filter(Boolean)
    .join(" · ");

  const image = side === "before" ? before?.url : after?.url;
  let body: React.ReactNode;
  if (kind.view === "none") {
    body = <Message>{`${kind.label} files have no preview here. Download it to open it.`}</Message>;
  } else if (file === null || image === null) {
    body = <Message>This image cannot be shown here. Download it to open it.</Message>;
  } else if (!image) {
    body = <Message>Loading…</Message>;
  } else {
    body = (
      <ImageStage
        viewer={viewer}
        state={{ ...state, mode: side === "split" ? "compare" : "output" }}
        shown={{ image, reference: side === "split" ? (before?.url ?? undefined) : undefined }}
        againstLabel="Before"
        outputLabel="After"
        alt={side === "before" ? `${result.name} before the pipeline` : `${result.name}, large`}
      />
    );
  }

  return (
    // React Flow leaves keys alone inside `nokey`, so Backspace here cannot delete a node.
    <div className="nokey flex h-[85vh] flex-col">
      <DialogHeader
        title={result.name}
        subtitle={facts}
        hasDivider
        onOpenChange={() => onOpen(null)}
        endContent={
          <Button
            label="Download"
            size="sm"
            variant="primary"
            icon={<Icon icon={Download} size="sm" />}
            onClick={() => void downloadResult(delivery, place, "studio")}
          />
        }
      />
      {body}
      <span className="border-border block border-t">
        <HStack gap={3} paddingInline={3} paddingBlock={2} vAlign="center" hAlign="between">
          <HStack gap={2} vAlign="center">
            <IconButton
              label="Previous result"
              tooltip="Previous (←)"
              icon={<ChevronLeft size={16} />}
              variant="ghost"
              size="sm"
              isDisabled={!previous}
              onClick={() => go(previous)}
            />
            <Text type="supporting" hasTabularNumbers>
              {`${position} of ${total}`}
            </Text>
            <IconButton
              label="Next result"
              tooltip="Next (→)"
              icon={<ChevronRight size={16} />}
              variant="ghost"
              size="sm"
              isDisabled={!next}
              onClick={() => go(next)}
            />
          </HStack>
          {kind.view !== "none" ? (
            <HStack gap={1} vAlign="center">
              {source?.file ? (
                <>
                  <SegmentedControl
                    label="Compare with the original"
                    size="sm"
                    value={side}
                    onChange={(value) => setChosen(value as Side)}
                  >
                    <SegmentedControlItem value="before" label="Before" />
                    <SegmentedControlItem value="after" label="After" />
                    {canSplit ? <SegmentedControlItem value="split" label="Split" /> : null}
                  </SegmentedControl>
                  <span className="mx-1 flex h-5">
                    <Divider orientation="vertical" />
                  </span>
                </>
              ) : null}
              <IconButton
                label="Zoom out"
                tooltip="Zoom out"
                icon={<Minus size={16} />}
                variant="ghost"
                size="sm"
                onClick={() => viewer.zoomStep(-1)}
              />
              <span className="w-12 text-center">
                <Text type="supporting" hasTabularNumbers>
                  {formatZoom(state.view.zoom)}
                </Text>
              </span>
              <IconButton
                label="Zoom in"
                tooltip="Zoom in"
                icon={<Plus size={16} />}
                variant="ghost"
                size="sm"
                onClick={() => viewer.zoomStep(1)}
              />
              <Button
                label="Fit"
                tooltip="Fit the image (0)"
                variant={state.fitted ? "secondary" : "ghost"}
                size="sm"
                onClick={() => viewer.fit()}
              />
              <Button
                label="1:1"
                tooltip="Actual pixels (1)"
                variant={!state.fitted && state.view.zoom === 1 ? "secondary" : "ghost"}
                size="sm"
                onClick={() => viewer.actualSize()}
              />
            </HStack>
          ) : null}
        </HStack>
      </span>
    </div>
  );
}

/**
 * A saved file opened large: the real file from the delivery, stepped through with the other
 * results, set against its source and downloaded on its own.
 */
export function ResultViewer({
  results,
  openId,
  onOpen,
  delivery,
  sources,
}: {
  /** The results that can be opened, in the order they are listed. */
  results: OutputResult[];
  openId: string | null;
  onOpen: (id: string | null) => void;
  delivery: Delivery | undefined;
  sources: SourceItem[];
}) {
  const viewed = viewedResult(results, openId);
  return (
    // Kept mounted while closed, so closing returns focus to the card that opened it.
    <Dialog
      isOpen={viewed !== null}
      onOpenChange={(open) => {
        if (!open) onOpen(null);
      }}
      width="90vw"
      maxHeight="92vh"
      aria-label={viewed?.result.name ?? "Result"}
    >
      {viewed && delivery ? (
        <ResultPanel viewed={viewed} delivery={delivery} sources={sources} onOpen={onOpen} />
      ) : null}
    </Dialog>
  );
}
