import { Button } from "@astryxdesign/core/Button";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Divider } from "@astryxdesign/core/Divider";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { ChevronDown, ChevronUp, Minus, Plus } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState, useSyncExternalStore } from "react";

import type { NodeRegistry } from "@hexlode/core/engine";
import type { NodeView } from "#/features/previews/previewer";
import { VIEWER_CANVAS_MIN_HEIGHT, VIEWER_MIN_HEIGHT } from "#/features/studio/constants";
import type { PreviewView, StudioSession } from "#/features/studio/studio-session";
import { formatZoom, type Size, splitAt, wheelFactor } from "#/features/studio/viewer-math";
import { inputPreview, readout, viewKind } from "#/features/studio/viewer-readout";
import type { ViewerMode, ViewerState, ViewerStore } from "#/features/studio/viewer-store";

/** The header's height, which stays when the Viewer is closed. */
const HEADER_HEIGHT = 44;
/** How far the arrow keys move the height and the split. */
const HEIGHT_STEP = 24;
const SPLIT_STEP = 0.05;

interface ShownView extends Omit<NodeView, "image" | "reference" | "diff"> {
  key: string;
  image?: string;
  reference?: string;
  diff?: string;
}

/** The language to highlight data a node made: JSON, an HTML snippet or CSS variables. */
function languageOf(format: string | undefined, text: string) {
  const start = text.trimStart();
  if (format === "json" || start.startsWith("{") || start.startsWith("[")) return "json";
  if (start.startsWith("<")) return "html";
  if (start.startsWith(":root")) return "css";
  return "plaintext";
}

/**
 * Asks the preview worker for the node's output at full preview size whenever the node, the mode
 * or the last render changes. Keeps the previous images until the new ones arrive, so the view
 * does not flash.
 */
function objectUrlOf(blob: Blob | undefined) {
  return blob ? URL.createObjectURL(blob) : undefined;
}

function useNodeView(
  session: StudioSession,
  request: { nodeId: string; mode: ViewerMode; against: ViewerState["against"] } | null,
  renderKey: unknown,
) {
  const [shown, setShown] = useState<ShownView | null>(null);
  const nodeId = request?.nodeId;
  const mode = request?.mode;
  const against = request?.against;
  const wanted = Boolean(nodeId && mode && against && renderKey);
  // Nothing to show: drop the last view, so it does not come back with the next request.
  if (!wanted && shown !== null) setShown(null);

  useEffect(() => {
    if (!nodeId || !mode || !against || !renderKey) return;
    let cancelled = false;
    void session
      .view(nodeId, mode, against)
      .then((view) => {
        if (cancelled || !view) return;
        setShown({
          ...view,
          key: `${nodeId}:${mode}:${against}`,
          image: objectUrlOf(view.image),
          reference: objectUrlOf(view.reference),
          diff: objectUrlOf(view.diff),
        });
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        const error = reason instanceof Error ? reason.message : "The Viewer could not show this.";
        setShown({ key: `${nodeId}:${mode}:${against}`, nodeId, error });
      });
    return () => {
      cancelled = true;
    };
  }, [session, nodeId, mode, against, renderKey]);

  // The images of a view go once the next view has replaced it on screen.
  useEffect(
    () => () => {
      for (const url of [shown?.image, shown?.reference, shown?.diff]) {
        if (url) URL.revokeObjectURL(url);
      }
    },
    [shown],
  );

  return shown;
}

/** The edge above the Viewer, dragged or moved with the arrow keys to change its height. */
function HeightHandle({
  viewer,
  height,
  limit,
  onDragging,
}: {
  viewer: ViewerStore;
  height: number;
  limit: number;
  onDragging: (dragging: boolean) => void;
}) {
  const [drag, setDrag] = useState<{ y: number; height: number } | null>(null);
  const resize = (next: number) => viewer.setHeight(Math.min(limit, next));
  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the pattern for a splitter; <hr> cannot take focus or a pointer drag.
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Viewer height"
      aria-valuemin={VIEWER_MIN_HEIGHT}
      aria-valuemax={limit}
      aria-valuenow={height}
      tabIndex={0}
      className="group absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize touch-none outline-none"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrag({ y: event.clientY, height });
        onDragging(true);
      }}
      onPointerMove={(event) => {
        if (drag) resize(drag.height + drag.y - event.clientY);
      }}
      onPointerUp={() => {
        setDrag(null);
        onDragging(false);
      }}
      onPointerCancel={() => {
        setDrag(null);
        onDragging(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp") resize(height + HEIGHT_STEP);
        else if (event.key === "ArrowDown") resize(height - HEIGHT_STEP);
        else return;
        event.preventDefault();
      }}
    >
      <span
        className={`group-hover:bg-accent group-focus-visible:bg-accent mx-auto mt-[3px] block h-0.5 w-full transition-colors ${drag ? "bg-accent" : ""}`}
      />
    </div>
  );
}

/** The image, zoomed and panned, with the compare split or the diff over it. */
function ImageStage({
  viewer,
  state,
  shown,
  againstLabel,
}: {
  viewer: ViewerStore;
  state: ViewerState;
  shown: ShownView;
  againstLabel: string;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [natural, setNatural] = useState<{ url: string; size: Size } | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number } | null>(null);
  const [splitting, setSplitting] = useState(false);
  const size = natural && natural.url === shown.image ? natural.size : null;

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
  const pixelated = zoom > 1 ? "[image-rendering:pixelated]" : "";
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
          className="absolute top-1/2 left-1/2 [transform:translate(-50%,-50%)_translate(var(--x),var(--y))_scale(var(--zoom))] shadow-sm"
          style={
            {
              width: size?.width,
              height: size?.height,
              visibility: size ? "visible" : "hidden",
              "--x": `${x}px`,
              "--y": `${y}px`,
              "--zoom": zoom,
            } as React.CSSProperties
          }
        >
          <img
            src={shown.image}
            alt="The sample after this node"
            draggable={false}
            className={`absolute inset-0 block h-full w-full ${pixelated} ${diffing ? "opacity-30" : ""}`}
            onLoad={(event) => {
              const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
              setNatural({ url: event.currentTarget.src, size: { width, height } });
            }}
          />
          {comparing ? (
            <img
              src={shown.reference}
              alt={againstLabel}
              draggable={false}
              className={`absolute inset-0 block h-full w-full object-contain [clip-path:inset(0_calc(100%-var(--reveal))_0_0)] ${pixelated}`}
              style={{ "--reveal": `${reveal * 100}%` } as React.CSSProperties}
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
            <Token label="Output" size="sm" />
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
                <span className="bg-border-emphasized h-3 w-0.5 rounded-full" />
                <span className="bg-border-emphasized h-3 w-0.5 rounded-full" />
              </span>
            </span>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** A short line in the middle of the Viewer, for when there is no image to show. */
function Message({ children }: { children: React.ReactNode }) {
  return (
    <span className="bg-muted flex min-h-0 flex-1 items-center justify-center px-6 text-center">
      <Text type="supporting">{children}</Text>
    </span>
  );
}

function diffSummary(shown: ShownView) {
  if (shown.changed === undefined || !shown.total) return null;
  if (shown.changed === 0) return "No pixels changed";
  const share = (shown.changed / shown.total) * 100;
  const percent = share < 0.1 ? "<0.1" : share < 10 ? share.toFixed(1) : Math.round(share);
  const scaled = shown.scaled ? " · sizes differ, so the reference is scaled" : "";
  return `${percent}% of pixels changed · up to ${shown.max} levels${scaled}`;
}

/**
 * The Viewer, docked below the canvas: the selected node's output on the sample image at full
 * preview size, zoomed and panned, compared with a split against the sample or the node's input,
 * or diffed. Data and document nodes show their text or facts.
 */
export function ViewerPanel({ session, registry }: { session: StudioSession; registry: NodeRegistry }) {
  const { viewer, store } = session;
  const state = useSyncExternalStore(viewer.subscribe, viewer.getState, viewer.getState);
  const studio = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const previews = useSyncExternalStore(session.subscribePreviews, session.getPreviews, session.getPreviews);
  const reduceMotion = useReducedMotion();
  const [section, setSection] = useState<HTMLElement | null>(null);
  const [limit, setLimit] = useState(Number.POSITIVE_INFINITY);
  const [dragging, setDragging] = useState(false);

  // The canvas keeps some height however tall the Viewer is dragged.
  useEffect(() => {
    const parent = section?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(([entry]) => {
      setLimit(Math.max(VIEWER_MIN_HEIGHT, entry.contentRect.height - VIEWER_CANVAS_MIN_HEIGHT - HEADER_HEIGHT));
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, [section]);

  // With nothing selected, the Viewer shows what the pipeline ends with.
  const node =
    studio.pipeline.nodes.find((candidate) => candidate.id === studio.selectedNodeId) ??
    studio.pipeline.nodes.find((candidate) => candidate.type === "output");
  const definition = node ? registry.get(node.type) : undefined;
  const preview: PreviewView | undefined = node ? previews.nodes[node.id] : undefined;
  const kind = preview ? viewKind(preview) : "none";
  const isImage = kind === "image" && state.open;
  const shown = useNodeView(
    session,
    node && isImage ? { nodeId: node.id, mode: state.mode, against: state.against } : null,
    previews.sample ? previews.nodes : null,
  );
  const current = shown && node && shown.nodeId === node.id ? shown : null;

  const facts = preview ? readout(preview, inputPreview(studio.pipeline, previews.nodes, node?.id ?? "")?.size) : null;
  const changeTone =
    facts?.change === "smaller"
      ? "text-green-vivid"
      : facts?.change === "larger"
        ? "text-orange-vivid"
        : "text-secondary";
  const sourceId = node
    ? studio.pipeline.connections.find((connection) => connection.target === node.id)?.source
    : undefined;
  const sourceNode = studio.pipeline.nodes.find((candidate) => candidate.id === sourceId);
  const sourceLabel = sourceNode ? (registry.get(sourceNode.type)?.label ?? "Input") : "Input";
  const againstLabel = state.against === "sample" ? "Sample" : sourceLabel;
  const bodyHeight = Math.min(state.height, limit);
  const summary = current && state.mode === "diff" ? diffSummary(current) : null;
  const noReference = current && state.mode !== "output" && !current.error && !current.reference && current.image;

  let body: React.ReactNode;
  if (!node || !definition) {
    body = <Message>Select a node to see its output on the sample image.</Message>;
  } else if (!preview) {
    body = <Message>Rendering the sample…</Message>;
  } else if (kind === "none") {
    body = (
      <Message>
        {preview.status === "skipped"
          ? `The sample image does not enter ${definition.label}, so it skips this branch.`
          : (preview.error ?? "This node made nothing from the sample image.")}
      </Message>
    );
  } else if (kind === "text") {
    body = (
      <span className="bg-muted block min-h-0 flex-1 overflow-hidden p-3">
        <CodeBlock
          code={preview.text ?? ""}
          language={languageOf(preview.format, preview.text ?? "")}
          size="sm"
          width="100%"
          maxHeight={bodyHeight - 24}
          isWrapped
        />
      </span>
    );
  } else if (kind === "document") {
    body = (
      <Message>
        {`${definition.label} makes a ${facts?.format ?? "document"} file${
          preview.size !== undefined ? ` of ${facts?.size}` : ""
        } from the sample. The Viewer draws images; press Run to get the file.`}
      </Message>
    );
  } else if (current?.error && !current.image) {
    body = <Message>{current.error}</Message>;
  } else if (current) {
    body = <ImageStage viewer={viewer} state={state} shown={current} againstLabel={againstLabel} />;
  } else {
    body = <Message>Loading the full-size preview…</Message>;
  }

  // Nothing to view until an image is in, so the canvas has the room.
  if (!previews.sample) return null;

  const spring = reduceMotion || dragging ? { duration: 0 } : { type: "spring" as const, stiffness: 420, damping: 40 };

  return (
    <section
      ref={setSection}
      aria-label="Viewer"
      className="border-border bg-surface relative flex shrink-0 flex-col border-t"
    >
      {state.open ? <HeightHandle viewer={viewer} height={bodyHeight} limit={limit} onDragging={setDragging} /> : null}
      <span className="flex shrink-0 items-center px-2" style={{ height: HEADER_HEIGHT }}>
        <HStack gap={2} vAlign="center" hAlign="between" width="100%">
          <HStack gap={2} vAlign="center">
            <IconButton
              label={state.open ? "Close the Viewer" : "Open the Viewer"}
              tooltip={state.open ? "Close the Viewer (V)" : "Open the Viewer (V)"}
              icon={state.open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
              variant="ghost"
              size="sm"
              onClick={() => viewer.toggle()}
            />
            <Text type="label" weight="semibold">
              Viewer
            </Text>
            {definition ? (
              <Text type="supporting" maxLines={1}>
                {definition.label}
              </Text>
            ) : null}
            {facts && kind !== "none" ? (
              <HStack gap={2} vAlign="center">
                {facts.format ? <Token label={facts.format} size="sm" /> : null}
                {facts.dimensions ? (
                  <Text type="supporting" hasTabularNumbers>
                    {facts.dimensions}
                  </Text>
                ) : null}
                <span className={changeTone}>
                  <Text type="supporting" color="inherit" hasTabularNumbers>
                    {facts.size}
                  </Text>
                </span>
              </HStack>
            ) : null}
            {summary ? (
              <Text type="supporting" hasTabularNumbers maxLines={1}>
                {summary}
              </Text>
            ) : null}
            {noReference ? (
              <Text type="supporting" maxLines={1}>
                Nothing comes before this node to compare with.
              </Text>
            ) : null}
          </HStack>
          {state.open && isImage ? (
            <HStack gap={1} vAlign="center">
              <SegmentedControl
                label="What the Viewer shows"
                size="sm"
                value={state.mode}
                onChange={(value) => viewer.setMode(value as ViewerMode)}
              >
                <SegmentedControlItem value="output" label="Output" />
                <SegmentedControlItem value="compare" label="Compare" />
                <SegmentedControlItem value="diff" label="Diff" />
              </SegmentedControl>
              {state.mode !== "output" ? (
                <SegmentedControl
                  label="Compare against"
                  size="sm"
                  value={state.against}
                  onChange={(value) => viewer.setAgainst(value as ViewerState["against"])}
                >
                  <SegmentedControlItem value="sample" label="Sample" />
                  <SegmentedControlItem value="input" label="Input" />
                </SegmentedControl>
              ) : null}
              <span className="mx-1 flex h-5">
                <Divider orientation="vertical" />
              </span>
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
      <AnimatePresence initial={false}>
        {state.open ? (
          <motion.div
            key="body"
            className="border-border flex min-h-0 flex-col overflow-hidden border-t"
            initial={{ height: 0 }}
            animate={{ height: bodyHeight }}
            exit={{ height: 0 }}
            transition={spring}
          >
            {body}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}
