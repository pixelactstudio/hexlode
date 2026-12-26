import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ContextMenu, type ContextMenuOption } from "@astryxdesign/core/ContextMenu";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  type EdgeChange,
  type FinalConnectionState,
  type Connection as FlowConnection,
  MiniMap,
  type NodeChange,
  Panel,
  ReactFlow,
  useReactFlow,
} from "@xyflow/react";
import {
  Copy,
  Map as MapIcon,
  Maximize,
  PackageCheck,
  Plus,
  Redo2,
  Settings2,
  Trash2,
  Undo2,
  Unlink,
  Workflow,
} from "lucide-react";
import { AnimatePresence, animate, motion } from "motion/react";
import { type DragEvent, type MouseEvent, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import type { ConnectionCheck, NodeRegistry } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import { droppedFiles, type LocalInputFile } from "#/features/image-input/folder";
import type { RunControllerState } from "#/features/runs/run-controller";
import {
  FIT_VIEW,
  FIT_VIEW_DELAY_MS,
  FIT_VIEW_DURATION_MS,
  GRID_STEP,
  INSERT_GAP,
  LAYOUT_COLUMN_GAP,
  LAYOUT_NODE_HEIGHT,
  LAYOUT_ROW_GAP,
  MINIMAP_MIN_HEIGHT,
  MINIMAP_MIN_WIDTH,
  MINIMAP_NODES,
  NODE_DRAG_TYPE,
  NUDGE_STEP_LARGE,
  QUICK_ADD_WIDTH,
  TIDY_DURATION_MS,
  REFUSED_NAMED,
} from "#/features/studio/constants";
import { isForSomethingElse } from "#/features/studio/keyboard";
import { layoutPipeline } from "#/features/studio/layout";
import { toneOf } from "#/features/studio/node-ui";
import { createStableList, nodeFacts } from "#/features/studio/node-view";
import { PipelineEdgeView, type PipelineFlowEdge } from "#/features/studio/pipeline-edge";
import { NODE_WIDTH, type PipelineFlowNode, PipelineNodeView } from "#/features/studio/pipeline-node";
import { QuickAddMenu } from "#/features/studio/quick-add-menu";
import { RunDock } from "#/features/studio/run-dock";
import type { PreviewState, StudioSession } from "#/features/studio/studio-session";
import type { StudioState } from "#/features/studio/studio-store";
import { track } from "#/features/usage/usage";
import { formatCount } from "#/lib/format";

const nodeTypes = { pipeline: PipelineNodeView };
const edgeTypes = { pipeline: PipelineEdgeView };

/**
 * React Flow's override variables, set to Astryx tokens. Its stylesheet sets the `-default`
 * variables outside any cascade layer, so only these win over it.
 */
const CANVAS_TOKENS = [
  "[--xy-background-color:var(--color-background-body)]",
  "[--xy-background-pattern-color:var(--color-border-emphasized)]",
  "[--xy-edge-stroke:var(--color-border-emphasized)]",
  "[--xy-edge-stroke-selected:var(--color-accent)]",
  "[--xy-connectionline-stroke:var(--color-accent)]",
  "[--xy-connectionline-stroke-width:2]",
  "[--xy-controls-button-background-color:var(--color-background-surface)]",
  "[--xy-controls-button-background-color-hover:var(--color-overlay-hover)]",
  "[--xy-controls-button-color:var(--color-text-primary)]",
  "[--xy-controls-button-color-hover:var(--color-text-primary)]",
  "[--xy-controls-button-border-color:var(--color-border)]",
  "[--xy-controls-box-shadow:var(--shadow-sm)]",
  "[--xy-selection-background-color:var(--color-accent-muted)]",
  "[--xy-selection-border:1px_solid_var(--color-accent)]",
  "[--xy-minimap-background-color:var(--color-background-surface)]",
  "[--xy-minimap-mask-background-color:var(--color-background-muted)]",
  "[--xy-minimap-mask-stroke-color:var(--color-accent)]",
  "[--xy-minimap-mask-stroke-width:2]",
  // The connection a dragged node would split.
  "[&_.is-insert-target_.react-flow__edge-path]:stroke-accent!",
  "[&_.is-insert-target_.react-flow__edge-path]:[stroke-width:3.5]!",
  "[&_.is-insert-refused_.react-flow__edge-path]:stroke-error!",
  "[&_.is-insert-refused_.react-flow__edge-path]:[stroke-dasharray:6_4]!",
].join(" ");

/**
 * Where a new node goes: at a point on the canvas, or connected after an output of another node.
 * `point` is where the pointer was, in pixels from the canvas's top left corner, for the picker
 * to open there.
 */
export interface AddNodeRequest {
  position: { x: number; y: number };
  after?: string;
  sourcePort?: string;
  point?: { x: number; y: number };
}

type MenuTarget =
  | { kind: "node"; id: string; point: { x: number; y: number } }
  | { kind: "edge"; id: string }
  | { kind: "pane"; position: { x: number; y: number }; point: { x: number; y: number } };

/** The connection a dragged node is over, and whether the node can go into it. */
type InsertTarget = { connectionId: string; status: ConnectionCheck["status"] | "unknown" };

/** A hint over the top of the canvas, with an optional action. */
function CanvasHint({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <Card padding={2} elevation="low">
      <HStack gap={3} vAlign="center" paddingInline={1}>
        <Text type="supporting">{text}</Text>
        {action}
      </HStack>
    </Card>
  );
}

/** The id of the connection under a point on the screen, if any. */
function connectionAt(x: number, y: number) {
  for (const element of document.elementsFromPoint(x, y)) {
    const id = element.closest(".react-flow__edge")?.getAttribute("data-id");
    if (id) return id;
  }
  return null;
}

const snap = (value: number) => Math.round(value / GRID_STEP) * GRID_STEP;

const prefersLessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function StudioCanvas({
  session,
  registry,
  studio,
  run,
  previews,
  nodeRequest,
  onAddNode,
  onAddOutput,
  onRun,
}: {
  session: StudioSession;
  registry: NodeRegistry;
  studio: StudioState;
  run: RunControllerState;
  previews: PreviewState;
  /** The open node picker, or null. */
  nodeRequest: AddNodeRequest | null;
  /** Opens the node picker for a new node at a point or after a node, or closes it with null. */
  onAddNode: (request: AddNodeRequest | null) => void;
  /** Adds an Output node after the given node, or after the end of the pipeline. */
  onAddOutput: (after?: string) => void;
  onRun: () => Promise<void>;
}) {
  const { store } = session;
  const flow = useReactFlow();
  const showToast = useToast();
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  const [menuTarget, setMenuTarget] = useState<MenuTarget | null>(null);
  const [insertTarget, setInsertTarget] = useState<InsertTarget | null>(null);
  /** Whether the user showed or hid the minimap; null until then. */
  const [minimapChoice, setMinimapChoice] = useState<boolean | null>(null);
  const showMinimap = minimapChoice ?? studio.pipeline.nodes.length > MINIMAP_NODES;
  const toggleMinimap = () => setMinimapChoice(!showMinimap);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const wrapper = useRef<HTMLDivElement>(null);
  /** Where the pointer last was over the canvas, in client pixels, or null when outside it. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const tidying = useRef(false);
  /** Whether the view still frames the whole pipeline, until the user pans, zooms or drags. */
  const framed = useRef(true);
  const dragStart = useRef<Pipeline | null>(null);
  const running = run.running;

  useEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Nodes grow when their image arrives and the canvas shrinks when a panel opens. The pipeline
  // stays in view through both, unless the user chose a view of their own. A run changes the nodes
  // too often to follow, so the view waits for its end.
  useEffect(() => {
    const isReady = size.width > 0 && size.height > 0 && Object.keys(measured).length > 0;
    if (running || !isReady) return;
    const timer = setTimeout(() => {
      if (!framed.current || tidying.current) return;
      void flow.fitView({ ...FIT_VIEW, duration: prefersLessMotion() ? 0 : FIT_VIEW_DURATION_MS });
    }, FIT_VIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [flow, size.width, size.height, measured, running]);

  // Each node and connection keeps its object while it is unchanged, so dragging one node or a
  // run updating one node's numbers re-renders only that node.
  const [stableNodes] = useState(() => createStableList<PipelineFlowNode>());
  const [stableEdges] = useState(() => createStableList<PipelineFlowEdge>());
  const stats = run.stats.status === "idle" ? undefined : run.stats;
  const imageCount = run.sources.length;

  const nodes = useMemo<PipelineFlowNode[]>(() => {
    const selected = new Set(studio.selectedNodeIds);
    return stableNodes(
      studio.pipeline.nodes.map((node) => {
        const definition = registry.get(node.type);
        const facts = nodeFacts(registry, node);
        const isFiles = definition?.hasInput === false;
        const summary = !isFiles
          ? facts.summary
          : imageCount > 0
            ? `${formatCount(imageCount)} image${imageCount === 1 ? "" : "s"}`
            : "No images yet";
        return {
          id: node.id,
          type: "pipeline",
          position: node.position,
          selected: selected.has(node.id),
          deletable: !isFiles,
          measured: measured[node.id],
          data: {
            type: node.type,
            label: definition?.label ?? node.type,
            category: definition?.category,
            summary,
            hasInput: definition?.hasInput ?? true,
            ports: facts.ports,
            stats: stats?.nodes[node.id],
            preview: previews.nodes[node.id],
            hasSample: previews.sample !== null,
            running,
          },
        };
      }),
    );
  }, [
    stableNodes,
    studio.pipeline.nodes,
    studio.selectedNodeIds,
    registry,
    measured,
    stats,
    imageCount,
    previews.nodes,
    previews.sample,
    running,
  ]);

  const edges = useMemo<PipelineFlowEdge[]>(() => {
    const selected = new Set(selectedEdges);
    const toneById = new Map(studio.pipeline.nodes.map((node) => [node.id, toneOf(registry.get(node.type)?.category)]));
    return stableEdges(
      studio.pipeline.connections.map((connection) => ({
        id: connection.id,
        type: "pipeline",
        source: connection.source,
        sourceHandle: connection.sourcePort,
        target: connection.target,
        animated: running,
        selected: selected.has(connection.id),
        className:
          insertTarget?.connectionId !== connection.id
            ? undefined
            : insertTarget.status === "refused"
              ? "is-insert-refused"
              : "is-insert-target",
        data: {
          check: studio.checks[connection.id],
          stats: stats?.connections[connection.id],
          running,
          from: toneById.get(connection.source) ?? "gray",
          to: toneById.get(connection.target) ?? "gray",
        },
      })),
    );
  }, [
    stableEdges,
    studio.pipeline.nodes,
    studio.pipeline.connections,
    studio.checks,
    registry,
    stats,
    running,
    selectedEdges,
    insertTarget,
  ]);

  // Removals go through removeElements, as one change, rather than as node and edge changes.
  const onNodesChange = (changes: NodeChange<PipelineFlowNode>[]) => {
    const positions: Record<string, { x: number; y: number }> = {};
    const sizes: Record<string, { width: number; height: number }> = {};
    let selection: Set<string> | null = null;
    let primary: string | undefined;
    for (const change of changes) {
      if (change.type === "position" && change.position) positions[change.id] = change.position;
      if (change.type === "select") {
        selection ??= new Set(store.getState().selectedNodeIds);
        if (change.selected) {
          selection.add(change.id);
          primary = change.id;
        } else {
          selection.delete(change.id);
        }
      }
      if (change.type === "dimensions" && change.dimensions) sizes[change.id] = change.dimensions;
    }
    if (Object.keys(sizes).length > 0) setMeasured((current) => ({ ...current, ...sizes }));
    if (Object.keys(positions).length > 0) store.moveNodes(positions);
    if (selection) store.setSelection([...selection], primary);
  };

  const onEdgesChange = (changes: EdgeChange<PipelineFlowEdge>[]) => {
    const select = changes.filter((change) => change.type === "select");
    if (select.length === 0) return;
    setSelectedEdges((current) => {
      const next = new Set(current);
      for (const change of select) {
        if (change.selected) next.add(change.id);
        else next.delete(change.id);
      }
      return [...next];
    });
  };

  const typeOf = (id: string) => studio.pipeline.nodes.find((node) => node.id === id)?.type ?? "";

  const removeElements = (nodeIds: string[], connectionIds: string[], method: "keyboard" | "menu") => {
    const types = nodeIds.map(typeOf).filter((type) => type && type !== "files");
    store.removeElements({ nodes: nodeIds, connections: connectionIds });
    setSelectedEdges((current) => current.filter((id) => !connectionIds.includes(id)));
    for (const nodeType of types) track("node_removed", { nodeType, method });
  };

  /** The nodes a node's menu acts on: the selection when the node is in it, else the node. */
  const targetsOf = (id: string) => {
    const { selectedNodeIds } = store.getState();
    return selectedNodeIds.includes(id) ? selectedNodeIds : [id];
  };

  /** Says why a connection was refused, or that it narrows the stream. */
  const explain = (check: ConnectionCheck) => {
    if (check.status === "refused") {
      showToast({ body: check.message, type: "error", uniqueID: "connection" });
    } else if (check.status === "narrows") {
      showToast({ body: check.message, uniqueID: "connection" });
    }
  };

  const onConnect = (connection: FlowConnection) => {
    const candidate = {
      source: connection.source,
      sourcePort: connection.sourceHandle ?? "out",
      target: connection.target,
    };
    const check = store.connect(candidate);
    track("connection_checked", {
      sourceType: typeOf(candidate.source),
      targetType: typeOf(candidate.target),
      decision: check.status,
    });
    explain(check);
  };

  /** The canvas point under a client point, snapped, where a new node's top left corner goes. */
  const placeAt = (point: { x: number; y: number }) => {
    const position = flow.screenToFlowPosition(point);
    return { x: snap(position.x), y: snap(position.y - 30) };
  };

  /** A client point in pixels from the canvas's top left corner, where the picker opens. */
  const onCanvas = (point: { x: number; y: number }) => {
    const bounds = wrapper.current?.getBoundingClientRect();
    return { x: point.x - (bounds?.left ?? 0), y: point.y - (bounds?.top ?? 0) };
  };

  // A connection dragged from an output and let go on empty canvas opens the picker there.
  const onConnectEnd = (event: globalThis.MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (running || state.isValid || state.toNode || !state.fromNode) return;
    if (state.fromHandle?.type !== "source") return;
    const end = "changedTouches" in event ? event.changedTouches[0] : event;
    if (!end) return;
    const target = document.elementFromPoint(end.clientX, end.clientY);
    if (!target || !wrapper.current?.contains(target) || target.closest(".react-flow__node")) {
      return;
    }
    const point = { x: end.clientX, y: end.clientY };
    onAddNode({
      position: placeAt(point),
      after: state.fromNode.id,
      sourcePort: state.fromHandle.id ?? undefined,
      point: onCanvas(point),
    });
  };

  const chooseNode = (type: string) => {
    const request = nodeRequest;
    onAddNode(null);
    if (!request || running) return;
    if (request.after) {
      const added = store.addNodeAfter(type, request.after, request.position, request.sourcePort);
      if (!added) return;
      track("node_added", { nodeType: type, method: "search" });
      track("connection_checked", {
        sourceType: typeOf(request.after),
        targetType: type,
        decision: added.check.status,
      });
      explain(added.check);
      return;
    }
    const id = store.addNode(type, request.position);
    if (id) track("node_added", { nodeType: type, method: "search" });
  };

  /** The connection under a dragged node: at the pointer, or else under the node's middle. */
  const connectionUnder = (event: globalThis.MouseEvent | TouchEvent, node: PipelineFlowNode) => {
    const at = "touches" in event ? event.touches[0] : event;
    const atPointer = at ? connectionAt(at.clientX, at.clientY) : null;
    if (atPointer) return atPointer;
    const width = node.measured?.width ?? NODE_WIDTH;
    const height = node.measured?.height ?? LAYOUT_NODE_HEIGHT;
    const middle = flow.flowToScreenPosition({
      x: node.position.x + width / 2,
      y: node.position.y + height / 2,
    });
    return connectionAt(middle.x, middle.y);
  };

  const onNodeDrag = (
    event: globalThis.MouseEvent | TouchEvent,
    node: PipelineFlowNode,
    dragged: PipelineFlowNode[],
  ) => {
    const { pipeline } = store.getState();
    const loose = !pipeline.connections.some(
      (connection) => connection.source === node.id || connection.target === node.id,
    );
    const connectionId =
      !running && dragged.length === 1 && loose && node.data.hasInput ? connectionUnder(event, node) : null;
    if (connectionId === (insertTarget?.connectionId ?? null)) return;
    setInsertTarget(connectionId ? { connectionId, status: store.checkInsert(connectionId, node.id).status } : null);
  };

  /** How a node dropped into a connection makes room for itself. */
  const room = () => ({
    sizes: measured,
    defaultSize: { width: NODE_WIDTH, height: LAYOUT_NODE_HEIGHT },
    gap: INSERT_GAP,
    grid: GRID_STEP,
  });

  const onNodeDragStop = (node: PipelineFlowNode) => {
    const target = insertTarget;
    const before = dragStart.current;
    setInsertTarget(null);
    dragStart.current = null;
    if (target && target.status !== "refused") {
      const check = store.insertNode(target.connectionId, node.id, {
        before: before ?? undefined,
        room: room(),
      });
      if (check.status !== "refused") {
        explain(check);
        return;
      }
    }
    if (target?.status === "refused") explain(store.checkInsert(target.connectionId, node.id));
    if (before) store.commitMove(before);
  };

  const onDragOver = (event: DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    // A node from the library can go into the connection under the pointer.
    const connectionId = event.dataTransfer.types.includes(NODE_DRAG_TYPE)
      ? connectionAt(event.clientX, event.clientY)
      : null;
    if (connectionId !== (insertTarget?.connectionId ?? null)) {
      setInsertTarget(connectionId ? { connectionId, status: "unknown" } : null);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const target = insertTarget;
    setInsertTarget(null);
    const position = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const type = event.dataTransfer.getData(NODE_DRAG_TYPE);
    if (type) {
      // The user chose the place, so the view stays put.
      framed.current = false;
      const at = { x: position.x - NODE_WIDTH / 2, y: position.y - 40 };
      if (target && !running) {
        const added = store.addNodeInto(type, target.connectionId, at, room());
        if (added) {
          track("node_added", { nodeType: type, method: "drag" });
          explain(added.check);
        }
        return;
      }
      const id = store.addNode(type, at);
      if (id) track("node_added", { nodeType: type, method: "drag" });
      return;
    }
    void droppedFiles(event.dataTransfer).then(addDropped);
  };

  /** Adds dropped files and names the refused ones, which only the Files node's panel lists. */
  const addDropped = async (files: LocalInputFile[]) => {
    if (files.length === 0) return;
    await session.runs.addFiles(files);
    const added = new Set(files.map((file) => file.relativePath));
    const refused = session.runs.getState().refused.flatMap(({ name }) => (added.has(name) ? [name] : []));
    if (refused.length === 0) return;
    const rest = refused.length - REFUSED_NAMED;
    const named = refused.slice(0, REFUSED_NAMED).join(", ");
    showToast({
      body: `Not added: ${named}${rest > 0 ? ` and ${formatCount(rest)} more` : ""}.`,
      type: "error",
      uniqueID: "refused",
    });
  };

  const beside = (id: string) => {
    const node = studio.pipeline.nodes.find((candidate) => candidate.id === id);
    return node ? { x: node.position.x + NODE_WIDTH + 60, y: node.position.y } : { x: 0, y: 0 };
  };

  /** Frames the selected nodes, or the whole pipeline when none is selected. */
  const frame = (ids: readonly string[] = store.getState().selectedNodeIds) => {
    framed.current = ids.length === 0;
    void flow.fitView({
      ...FIT_VIEW,
      duration: prefersLessMotion() ? 0 : FIT_VIEW_DURATION_MS,
      ...(ids.length > 0 ? { nodes: ids.map((id) => ({ id })) } : {}),
    });
  };

  /** Lays the pipeline out in columns, gliding the nodes there, as one undo step. */
  const tidy = () => {
    if (tidying.current) return;
    const { pipeline } = store.getState();
    const target = layoutPipeline(pipeline, {
      sizes: measured,
      defaultSize: { width: NODE_WIDTH, height: LAYOUT_NODE_HEIGHT },
      ports: Object.fromEntries(
        pipeline.nodes.map((node) => [node.id, nodeFacts(registry, node).ports.map((p) => p.id)]),
      ),
      columnGap: LAYOUT_COLUMN_GAP,
      rowGap: LAYOUT_ROW_GAP,
      grid: GRID_STEP,
    });
    const moves = pipeline.nodes.some(
      (node) => target[node.id].x !== node.position.x || target[node.id].y !== node.position.y,
    );
    if (!moves) {
      frame([]);
      return;
    }
    if (prefersLessMotion()) {
      store.placeNodes(target);
      requestAnimationFrame(() => frame([]));
      return;
    }
    tidying.current = true;
    const from = new Map(pipeline.nodes.map((node) => [node.id, node.position]));
    const at = (progress: number) =>
      Object.fromEntries(
        [...from].map(([id, start]) => [
          id,
          {
            x: start.x + (target[id].x - start.x) * progress,
            y: start.y + (target[id].y - start.y) * progress,
          },
        ]),
      );
    animate(0, 1, {
      duration: TIDY_DURATION_MS / 1000,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (progress) => store.moveNodes(at(progress)),
      onComplete: () => {
        store.moveNodes(target);
        store.commitMove(pipeline);
        tidying.current = false;
        frame([]);
      },
    });
  };

  /** Opens the picker at the pointer: after the selected node when exactly one is selected. */
  const openAtPointer = () => {
    const point = pointer.current;
    if (!point || running) return;
    const { selectedNodeIds } = store.getState();
    onAddNode({
      position: placeAt(point),
      after: selectedNodeIds.length === 1 ? selectedNodeIds[0] : undefined,
      point: onCanvas(point),
    });
  };

  // The canvas's own keys. They run before React Flow's, so arrow keys move the selection once,
  // with undo, and Tab over the canvas opens the picker rather than moving focus.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (nodeRequest || isForSomethingElse(event)) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const mod = event.metaKey || event.ctrlKey;
    const { selectedNodeIds, pipeline } = store.getState();
    if (mod && !event.altKey && !event.shiftKey && key === "a") {
      event.preventDefault();
      store.setSelection(pipeline.nodes.map((node) => node.id));
      return;
    }
    if (mod || event.altKey) return;
    const arrows: Record<string, { x: number; y: number }> = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    };
    if (key in arrows) {
      if (selectedNodeIds.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? NUDGE_STEP_LARGE : GRID_STEP;
      store.nudgeNodes(selectedNodeIds, { x: arrows[key].x * step, y: arrows[key].y * step });
      return;
    }
    if (event.shiftKey) return;
    // Handled here, not by React Flow, whose delete key stops working once it misses the release
    // of another key, as after a shortcut.
    if (key === "Delete" || key === "Backspace") {
      if (running || (selectedNodeIds.length === 0 && selectedEdges.length === 0)) return;
      event.preventDefault();
      removeElements(selectedNodeIds, selectedEdges, "keyboard");
    } else if (key === "Tab") {
      if (!pointer.current) return;
      event.preventDefault();
      event.stopPropagation();
      openAtPointer();
    } else if (key === "l") {
      event.preventDefault();
      tidy();
    } else if (key === "m") {
      event.preventDefault();
      toggleMinimap();
    } else if (key === "f") {
      event.preventDefault();
      frame();
    }
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const menuItems = (): ContextMenuOption[] => {
    if (!menuTarget) return [];
    if (menuTarget.kind === "edge") {
      return [
        {
          label: "Delete connection",
          icon: Trash2,
          isDisabled: running,
          onClick: () => store.removeConnections([menuTarget.id]),
        },
      ];
    }
    if (menuTarget.kind === "pane") {
      return [
        {
          label: "Add node here…",
          icon: Plus,
          isDisabled: running,
          onClick: () => onAddNode({ position: menuTarget.position, point: onCanvas(menuTarget.point) }),
        },
        { type: "divider" },
        { label: "Undo", icon: Undo2, isDisabled: !studio.canUndo, onClick: () => store.undo() },
        { label: "Redo", icon: Redo2, isDisabled: !studio.canRedo, onClick: () => store.redo() },
        { type: "divider" },
        { label: "Tidy layout", icon: Workflow, onClick: tidy },
        { label: "Fit to screen", icon: Maximize, onClick: () => frame([]) },
        {
          label: showMinimap ? "Hide minimap" : "Show minimap",
          icon: MapIcon,
          onClick: toggleMinimap,
        },
      ];
    }
    const node = studio.pipeline.nodes.find((candidate) => candidate.id === menuTarget.id);
    const definition = node ? registry.get(node.type) : undefined;
    if (!node || !definition) return [];
    const isFiles = definition.hasInput === false;
    return [
      {
        label: isFiles ? "Show images" : "Settings",
        icon: Settings2,
        onClick: () => store.select(node.id),
      },
      {
        label: "Add node after…",
        icon: Plus,
        isDisabled: running,
        onClick: () => onAddNode({ position: beside(node.id), after: node.id, point: onCanvas(menuTarget.point) }),
      },
      ...(node.type === "output"
        ? []
        : [
            {
              label: "Add Output after",
              icon: PackageCheck,
              isDisabled: running,
              onClick: () => onAddOutput(node.id),
            },
          ]),
      ...(isFiles
        ? []
        : [
            {
              label: "Duplicate",
              icon: Copy,
              isDisabled: running,
              onClick: () => store.duplicateNodes(targetsOf(node.id)),
            },
          ]),
      { type: "divider" },
      {
        label: "Disconnect",
        icon: Unlink,
        isDisabled: running,
        onClick: () => store.disconnectNode(node.id),
      },
      ...(isFiles
        ? []
        : [
            {
              label: "Delete",
              icon: Trash2,
              isDisabled: running,
              onClick: () => removeElements(targetsOf(node.id), [], "menu"),
            },
          ]),
    ];
  };

  const hasOutput = studio.pipeline.nodes.some((node) => node.type === "output");
  const roomForMinimap = size.width >= MINIMAP_MIN_WIDTH && size.height >= MINIMAP_MIN_HEIGHT;

  // The open picker: where it opens on the canvas, and what its source output can feed.
  const picker = (() => {
    if (!nodeRequest) return null;
    const canvas = size;
    const at = nodeRequest.point ?? { x: (canvas.width - QUICK_ADD_WIDTH) / 2, y: canvas.height * 0.18 };
    const source = nodeRequest.after ? studio.pipeline.nodes.find((node) => node.id === nodeRequest.after) : undefined;
    if (!source) return { at, canvas };
    const { ports } = nodeFacts(registry, source);
    const port = ports.find((candidate) => candidate.id === nodeRequest.sourcePort) ?? ports[0];
    const label = registry.get(source.type)?.label ?? source.type;
    return {
      at,
      canvas,
      sourceLabel: ports.length > 1 && port ? `${label} · ${port.label}` : label,
      checks: store.checksAfter(source.id, nodeRequest.sourcePort),
      fromConnection: nodeRequest.sourcePort !== undefined && nodeRequest.point !== undefined,
    };
  })();

  return (
    // Shift and right-click opens the browser's own menu instead of the Studio's. The pointer
    // handlers only note where the pointer is, for shortcuts that open at it.
    // biome-ignore lint/a11y/noStaticElementInteractions: the canvas inside is the control.
    <div
      ref={wrapper}
      className="relative h-full w-full overflow-hidden [&>*:first-child]:h-full"
      onContextMenuCapture={(event) => {
        if (event.shiftKey) event.stopPropagation();
      }}
      onPointerMove={(event) => {
        pointer.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerLeave={() => {
        pointer.current = null;
      }}
      onDragLeave={(event) => {
        if (!wrapper.current?.contains(event.relatedTarget as Node | null)) setInsertTarget(null);
      }}
    >
      <ContextMenu items={menuItems()} label="Canvas menu" menuWidth={200} size="sm">
        <ReactFlow<PipelineFlowNode, PipelineFlowEdge>
          className={CANVAS_TOKENS}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectEnd={onConnectEnd}
          onMoveStart={(event) => {
            // Moves the page makes itself carry no event.
            if (event) framed.current = false;
          }}
          onNodeDragStart={() => {
            framed.current = false;
            dragStart.current = store.getState().pipeline;
          }}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={(_event, node) => onNodeDragStop(node)}
          onNodeContextMenu={(event: MouseEvent, node) => {
            // A node in a larger selection keeps it, so the menu acts on all of them.
            store.setSelection(targetsOf(node.id), node.id);
            setSelectedEdges([]);
            setMenuTarget({
              kind: "node",
              id: node.id,
              point: { x: event.clientX, y: event.clientY },
            });
          }}
          onEdgeContextMenu={(_event: MouseEvent, edge) => {
            setSelectedEdges([edge.id]);
            store.select(null);
            setMenuTarget({ kind: "edge", id: edge.id });
          }}
          onPaneContextMenu={(event) => {
            setMenuTarget({
              kind: "pane",
              position: placeAt({ x: event.clientX, y: event.clientY }),
              point: { x: event.clientX, y: event.clientY },
            });
          }}
          onPaneClick={() => {
            store.select(null);
            setSelectedEdges([]);
          }}
          onDragOver={onDragOver}
          onDrop={onDrop}
          deleteKeyCode={null}
          multiSelectionKeyCode={["Meta", "Control", "Shift"]}
          fitView
          fitViewOptions={FIT_VIEW}
          minZoom={0.2}
          maxZoom={2}
          snapToGrid
          snapGrid={[GRID_STEP, GRID_STEP]}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={GRID_STEP} size={1.2} />
          <Controls
            showInteractive={false}
            position="bottom-left"
            onZoomIn={() => {
              framed.current = false;
            }}
            onZoomOut={() => {
              framed.current = false;
            }}
            onFitView={() => {
              framed.current = true;
            }}
            fitViewOptions={{ ...FIT_VIEW, duration: FIT_VIEW_DURATION_MS }}
            className="overflow-hidden rounded-lg"
          >
            <ControlButton onClick={tidy} title="Tidy layout (L)" aria-label="Tidy layout">
              <Workflow />
            </ControlButton>
            <ControlButton
              onClick={toggleMinimap}
              title={showMinimap ? "Hide minimap (M)" : "Show minimap (M)"}
              aria-label={showMinimap ? "Hide minimap" : "Show minimap"}
              aria-pressed={showMinimap}
            >
              <MapIcon />
            </ControlButton>
          </Controls>
          {showMinimap && roomForMinimap ? (
            <MiniMap<PipelineFlowNode>
              position="bottom-right"
              pannable
              zoomable
              ariaLabel="Minimap"
              nodeColor={(node) => `var(--color-text-${toneOf(node.data.category)})`}
              nodeBorderRadius={8}
              nodeStrokeWidth={0}
              offsetScale={2}
              className="border-border overflow-hidden rounded-lg border shadow-sm"
            />
          ) : null}
          {hasOutput ? null : (
            <Panel position="top-center">
              <CanvasHint
                text="Nothing is saved without an Output node."
                action={<Button label="Add Output" size="sm" isDisabled={running} onClick={() => onAddOutput()} />}
              />
            </Panel>
          )}
          <Panel position="bottom-center">
            <RunDock runs={session.runs} run={run} hasOutput={hasOutput} onRun={onRun} />
          </Panel>
        </ReactFlow>
      </ContextMenu>
      <AnimatePresence>
        {picker?.fromConnection ? (
          // Where the connection was let go: the new node goes here.
          <motion.span
            key="anchor"
            className="bg-accent ring-accent-muted pointer-events-none absolute z-10 -mt-1.5 -ml-1.5 size-3 rounded-full ring-4"
            style={{ left: picker.at.x, top: picker.at.y }}
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0, opacity: 0 }}
          />
        ) : null}
        {picker ? (
          <QuickAddMenu
            key="picker"
            registry={registry}
            hasFiles={studio.pipeline.nodes.some((node) => node.type === "files")}
            placement={{ at: picker.at, canvas: picker.canvas }}
            sourceLabel={picker.sourceLabel}
            checks={picker.checks}
            onChoose={chooseNode}
            onClose={() => onAddNode(null)}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
}
