import { Button } from "@astryxdesign/core/Button";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Divider } from "@astryxdesign/core/Divider";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { HStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { ChevronDown, ChevronUp, Minus, Plus } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState, useSyncExternalStore } from "react";

import type { NodeRegistry } from "@hexlode/core/engine";
import type { NodeView } from "#/features/previews/previewer";
import { VIEWER_CANVAS_MIN_HEIGHT, VIEWER_MIN_HEIGHT } from "#/features/studio/constants";
import { type PreviewView, type StudioSession, viewedNode } from "#/features/studio/studio-session";
import { ImageStage } from "#/features/studio/image-stage";
import { formatZoom } from "#/features/studio/viewer-math";
import { inputPreview, readout, viewKind } from "#/features/studio/viewer-readout";
import type { ViewerMode, ViewerState, ViewerStore } from "#/features/studio/viewer-store";

/** The header's height, which stays when the Viewer is closed. */
const HEADER_HEIGHT = 44;
/** How far an arrow key moves the height. */
const HEIGHT_STEP = 24;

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

function objectUrlOf(blob: Blob | undefined) {
  return blob ? URL.createObjectURL(blob) : undefined;
}

/**
 * Asks the preview worker for the node's output at full preview size whenever the node, the mode
 * or the node's own output changes. Keeps the previous images until the new ones arrive, so the
 * view does not flash, and says when what it shows is not yet what was asked for.
 */
function useNodeView(
  session: StudioSession,
  request: { nodeId: string; mode: ViewerMode; against: ViewerState["against"] } | null,
  previewKey: string | undefined,
) {
  const [shown, setShown] = useState<ShownView | null>(null);
  const nodeId = request?.nodeId;
  const mode = request?.mode;
  const against = request?.against;
  const wanted = Boolean(nodeId && mode && against && previewKey);
  const key = `${nodeId}:${mode}:${against}:${previewKey}`;
  // Nothing to show: drop the last view, so it does not come back with the next request.
  if (!wanted && shown !== null) setShown(null);

  useEffect(() => {
    if (!nodeId || !mode || !against || !previewKey) return;
    let cancelled = false;
    void session
      .view(nodeId, mode, against)
      .then((view) => {
        if (cancelled || !view) return;
        setShown({
          ...view,
          key,
          image: objectUrlOf(view.image),
          reference: objectUrlOf(view.reference),
          diff: objectUrlOf(view.diff),
        });
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        const error = reason instanceof Error ? reason.message : "The Viewer could not show this.";
        setShown({ key, nodeId, error });
      });
    return () => {
      cancelled = true;
    };
  }, [session, nodeId, mode, against, previewKey, key]);

  // The images of a view go once the next view has replaced it on screen.
  useEffect(
    () => () => {
      for (const url of [shown?.image, shown?.reference, shown?.diff]) {
        if (url) URL.revokeObjectURL(url);
      }
    },
    [shown],
  );

  return { shown, loading: wanted && shown?.key !== key };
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
  const node = viewedNode(studio.pipeline, studio.selectedNodeId);
  const definition = node ? registry.get(node.type) : undefined;
  const preview: PreviewView | undefined = node ? previews.nodes[node.id] : undefined;
  const kind = preview ? viewKind(preview) : "none";
  const isImage = kind === "image" && state.open;
  const { shown, loading } = useNodeView(
    session,
    node && isImage ? { nodeId: node.id, mode: state.mode, against: state.against } : null,
    previews.sample ? preview?.key : undefined,
  );
  /** The last view, once it is the one asked for. Until then its images stay on screen. */
  const current = loading ? null : shown;
  const rendering = node !== undefined && previews.updating.has(node.id);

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
  // The numbers of the last diff stay while the next one is made, so the header does not jump.
  const summary = shown && shown.nodeId === node?.id && state.mode === "diff" ? diffSummary(shown) : null;
  const noReference = current && state.mode !== "output" && !current.error && !current.reference && current.image;

  let body: React.ReactNode;
  if (!node || !definition) {
    body = <Message>Select a node to see its output on the sample image.</Message>;
  } else if (!preview) {
    body = <Message>{rendering ? "Rendering the sample…" : `The sample does not reach ${definition.label}.`}</Message>;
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
  } else if (shown?.image) {
    body = <ImageStage viewer={viewer} state={state} shown={shown} againstLabel={againstLabel} />;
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
      aria-busy={state.open && (loading || rendering)}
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
            <Text type="supporting">Viewer</Text>
            {definition ? (
              <Text type="label" weight="semibold" maxLines={1}>
                {definition.label}
              </Text>
            ) : null}
            {facts && kind !== "none" ? (
              <span className="flex shrink-0 items-center gap-2 whitespace-nowrap">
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
              </span>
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
            {/* Always in place, so it moves nothing; the delay keeps it away from quick updates. */}
            <span
              aria-hidden="true"
              className={`flex transition-opacity ${state.open && (loading || rendering) ? "opacity-100 delay-150" : "opacity-0"}`}
            >
              <StatusDot variant="neutral" label="Updating" isPulsing />
            </span>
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
