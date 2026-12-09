import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent, LayoutHeader, LayoutPanel } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { Popover } from "@astryxdesign/core/Popover";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { useToast } from "@astryxdesign/core/Toast";
import { useNavigate } from "@tanstack/react-router";
import { type ReactFlowInstance, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { CircleHelp, Download, Link2, Play, Plus, Redo2, Save, Settings, Undo2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { describeEstimate } from "@hexlode/core/engine";
import { useIsApiConfigured } from "#/features/api/api-context";
import { PublishToHubDialog } from "#/features/hub/publish-to-hub-dialog";
import type { FolderTarget } from "@hexlode/host-browser";
import { withCustomNodeTypes } from "#/features/custom-nodes/registry";
import { useCustomNodeLoader } from "#/features/custom-nodes/use-custom-nodes";
import { pickOutputFolder } from "#/features/image-input/folder";
import { productRegistry } from "@hexlode/core/nodes";
import { useSharePipeline } from "#/features/pipeline-tools/use-share-pipeline";
import { draftStore, type RecoverableDraft } from "#/features/pipelines/draft";
import {
  exportPipelineFile,
  importPipelineFile,
  type NamedPipeline,
  PipelineFileError,
  pipelineFileName,
  validatePipeline,
} from "@hexlode/format";
import { pipelineStore } from "#/features/pipelines/storage";
import type { SavedPipeline } from "#/features/pipelines/types";
import { QUICK_TOOL_GROUPS } from "#/features/quick-tools/tool-ui";
import { QUICK_TOOL_DEFINITIONS } from "#/features/quick-tools/tools";
import { EngineGate } from "#/features/runs/engine-unavailable";
import { downloadDelivery } from "#/features/runs/run-controller";
import { useController, useRunState } from "#/features/runs/use-run-controller";
import {
  DRAFT_SAVE_DELAY_MS,
  FIT_VIEW,
  INSPECTOR_WIDTH,
  LIBRARY_RAIL_WIDTH,
  LIBRARY_WIDTH,
  STUDIO_MIN_WIDTH,
} from "#/features/studio/constants";
import { DescribeBox } from "#/features/studio/describe-box";
import { isForSomethingElse } from "#/features/studio/keyboard";
import { NodeInspector } from "#/features/studio/node-inspector";
import { NodeLibrary } from "#/features/studio/node-library";
import { PipelineName } from "#/features/studio/pipeline-name";
import { NODE_WIDTH } from "#/features/studio/pipeline-node";
import { ResultsDrawer } from "#/features/studio/results-drawer";
import { RunWatchContext } from "#/features/studio/run-watch-context";
import { SampleStrip } from "#/features/studio/sample-strip-view";
import { type AddNodeRequest, StudioCanvas } from "#/features/studio/studio-canvas";
import { OpenDialog, SaveDialog, SettingsDialog, StudioHelp, TemplatePicker } from "#/features/studio/studio-dialogs";
import { ToolDialog } from "#/features/studio/tool-dialog";
import { embedProblem } from "#/features/studio/embed-snippet";
import { useEmbedPipeline } from "#/features/studio/use-embed-pipeline";
import { createStudioSession, type StudioSession } from "#/features/studio/studio-session";
import type { CustomNodeChoice } from "#/features/studio/studio-store";
import { ViewerPanel } from "#/features/studio/viewer-panel";
import { analyticsNodeType, pipelineShape } from "#/features/usage/pipeline-shape";
import { track } from "#/features/usage/usage";
import { usePageView } from "#/features/usage/use-page-view";
import { useHydrated } from "#/lib/browser-value";
import { downloadBlob } from "#/lib/download";
import { formatCount } from "#/lib/format";

const registry = productRegistry;
/** What files and drafts are checked against: every built-in node, and any custom node type. */
const fileCatalogue = withCustomNodeTypes(registry);
const NO_PIPELINES: never[] = [];

function useWideEnough() {
  const query = `(min-width: ${STUDIO_MIN_WIDTH}px)`;
  return useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}

function NarrowScreen() {
  return (
    <Center height="100%">
      <EmptyState
        title="The Studio needs a larger screen"
        description="Open it on a desktop or widen this window. The quick tools work on any screen."
        actions={
          <VStack gap={2}>
            {QUICK_TOOL_GROUPS.flatMap((group) => group.tools).map((tool) => (
              <Link key={tool} href={QUICK_TOOL_DEFINITIONS[tool].path} hasUnderline isStandalone>
                {QUICK_TOOL_DEFINITIONS[tool].title}
              </Link>
            ))}
          </VStack>
        }
      />
    </Center>
  );
}

/** Where a new node goes when nothing says otherwise: the middle of the visible canvas. */
function viewCentre(flow: Pick<ReactFlowInstance, "getViewport">, nodeCount: number) {
  const { x, y, zoom } = flow.getViewport();
  const bounds = document.querySelector(".react-flow")?.getBoundingClientRect();
  const offset = nodeCount * 12;
  return bounds
    ? {
        x: (bounds.width / 2 - x) / zoom - NODE_WIDTH / 2 + offset,
        y: (bounds.height / 2 - y) / zoom - 60 + offset,
      }
    : { x: offset, y: offset };
}

/** Whether the Studio can open a pipeline: every node in it is known and its connections fit. */
function usable(pipeline: Parameters<typeof validatePipeline>[0]) {
  try {
    validatePipeline(pipeline, fileCatalogue);
    return true;
  } catch {
    return false;
  }
}

/** The saved pipeline or the draft to open, or null to offer the templates. */
function initialPipeline(savedPipelineId: string | undefined) {
  const draft = draftStore().read();
  const saved = savedPipelineId ? pipelineStore().get(savedPipelineId) : undefined;
  if (saved) {
    if (draft?.savedId === saved.id && usable(draft.pipeline)) {
      const changed = JSON.stringify(draft.pipeline) !== JSON.stringify(saved.pipeline);
      return { named: draft, savedId: saved.id, dirty: changed || draft.name !== saved.name };
    }
    return { named: saved, savedId: saved.id, dirty: false };
  }
  if (!savedPipelineId && draft && draft.savedId === null && usable(draft.pipeline)) {
    return { named: draft, savedId: null, dirty: draft.dirty ?? true };
  }
  return null;
}

/**
 * Whether the store already holds the pipeline at the address. The first save points the address
 * at it: it is kept, with its undo history and selection.
 */
function keepsPipeline(store: StudioSession["store"], savedPipelineId: string | undefined) {
  return savedPipelineId !== undefined && store.getState().savedId === savedPipelineId;
}

function Studio({ session, savedPipelineId }: { session: StudioSession; savedPipelineId?: string }) {
  const { store, runs } = session;
  const studio = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const viewerOpen = useSyncExternalStore(
    session.viewer.subscribe,
    () => session.viewer.getState().open,
    () => false,
  );
  /** The results and the Viewer share the space under the canvas: opening one folds the other. */
  const [resultsOpen, setResultsOpen] = useState(true);
  const run = useRunState(runs);
  const previews = useSyncExternalStore(session.subscribePreviews, session.getPreviews, session.getPreviews);
  const saved = useSyncExternalStore(pipelineStore().subscribe, pipelineStore().list, () => NO_PIPELINES);
  const flow = useReactFlow();
  const showToast = useToast();
  const share = useSharePipeline();
  const embed = useEmbedPipeline();
  const hasApi = useIsApiConfigured();
  const navigate = useNavigate();
  const importInput = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<"templates" | "discard" | "save" | "open" | "settings" | "tool" | "hub" | null>(
    null,
  );
  /** Unsaved changes from another tab, offered when this tab starts without a pipeline. */
  const [recovery, setRecovery] = useState<RecoverableDraft | null>(null);
  const [nodeRequest, setNodeRequest] = useState<AddNodeRequest | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);

  // An address with nothing to open offers the templates, and any unsaved changes from another
  // tab. The effect below opens what there is.
  const [addressSeen, setAddressSeen] = useState<{ id: string | undefined } | null>(null);
  if (addressSeen === null || addressSeen.id !== savedPipelineId) {
    setAddressSeen({ id: savedPipelineId });
    if (!keepsPipeline(store, savedPipelineId) && !initialPipeline(savedPipelineId)) {
      setRecovery(draftStore().recoverable());
      setDialog("templates");
    }
  }

  useEffect(() => {
    if (keepsPipeline(store, savedPipelineId)) return;
    const initial = initialPipeline(savedPipelineId);
    if (initial) {
      store.load(initial.named, initial.savedId, { dirty: initial.dirty });
      requestAnimationFrame(() => void flow.fitView(FIT_VIEW));
    }
    session.refresh();
  }, [savedPipelineId, session, store, flow]);

  // Keep this tab's pipeline, so a reload does not lose it, and unsaved changes for a new tab to offer.
  // Leaving the page writes changes still waiting for the delay, so the last edits are kept.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = () => {
      timer = undefined;
      const { savedId, dirty } = store.getState();
      draftStore().write({ ...store.named(), savedId, dirty });
    };
    const flush = () => {
      if (timer === undefined) return;
      clearTimeout(timer);
      write();
    };
    const unsubscribe = store.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(write, DRAFT_SAVE_DELAY_MS);
    });
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      unsubscribe();
      flush();
    };
  }, [store]);

  const centre = () => viewCentre(flow, store.getState().pipeline.nodes.length);

  const addNode = (type: string, method: "click" | "search", request?: AddNodeRequest) => {
    const position = request?.position ?? centre();
    if (request?.after) {
      const added = store.addNodeAfter(type, request.after, position);
      if (added) {
        track("node_added", { nodeType: analyticsNodeType(type), method });
        if (added.check.status === "refused") {
          showToast({ body: added.check.message, type: "error", uniqueID: "connection" });
        }
      }
      return;
    }
    const id = store.addNode(type, position);
    if (id) track("node_added", { nodeType: analyticsNodeType(type), method });
  };

  /** Adds a custom node from the Hub, listing its module in the pipeline. */
  const addCustomNode = (choice: CustomNodeChoice, method: "click" | "search") => {
    const id = store.addCustomNode(choice, centre());
    if (id) track("node_added", { nodeType: "custom", method });
  };

  /** Adds an Output after a node, or after the one node nothing follows yet. */
  const addOutput = (after?: string) => {
    const { pipeline, selectedNodeId } = store.getState();
    const leaves = pipeline.nodes.filter(
      (node) => node.type !== "output" && !pipeline.connections.some((connection) => connection.source === node.id),
    );
    const selected = pipeline.nodes.find((node) => node.id === selectedNodeId && node.type !== "output");
    const source = after ?? selected?.id ?? (leaves.length === 1 ? leaves[0].id : undefined);
    const node = pipeline.nodes.find((candidate) => candidate.id === source);
    addNode("output", "click", {
      position: node ? { x: node.position.x + NODE_WIDTH + 60, y: node.position.y } : centre(),
      after: source,
    });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isForSomethingElse(event)) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) store.redo();
        else store.undo();
      } else if (mod && key === "y") {
        event.preventDefault();
        store.redo();
      } else if (mod && key === "s") {
        event.preventDefault();
        setDialog("save");
      } else if (mod && key === "k") {
        event.preventDefault();
        setNodeRequest({ position: viewCentre(flow, store.getState().pipeline.nodes.length) });
      } else if (mod && key === "d") {
        event.preventDefault();
        const { selectedNodeIds } = store.getState();
        if (!runs.getState().running) store.duplicateNodes(selectedNodeIds);
      } else if (!mod && !event.altKey && session.viewer.handleKey(key)) {
        event.preventDefault();
      }
    };
    // Copy and paste carry the selected nodes as pipeline file text, so they also reach
    // another tab or a text editor.
    const onCopy = (event: ClipboardEvent) => {
      if (isForSomethingElse(event) || !window.getSelection()?.isCollapsed) return;
      const text = store.copySelection();
      if (!text || !event.clipboardData) return;
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
    };
    const onPaste = (event: ClipboardEvent) => {
      if (isForSomethingElse(event) || runs.getState().running) return;
      const text = event.clipboardData?.getData("text/plain");
      if (!text) return;
      if (store.paste(text).length > 0) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [store, runs, flow, session]);

  const selected = studio.pipeline.nodes.find((node) => node.id === studio.selectedNodeId);
  const hasFiles = studio.pipeline.nodes.some((node) => node.type === "files");
  const hasOutput = studio.pipeline.nodes.some((node) => node.type === "output");
  // Drop cannot run every pipeline; the menu says why instead of copying a snippet that fails.
  const notEmbeddable = embedProblem(studio);

  const start = async () => {
    await session.sync();
    const folders = new Map<string, FolderTarget>();
    for (const node of studio.pipeline.nodes) {
      if (node.type !== "output" || node.settings.destination !== "folder") continue;
      try {
        folders.set(node.id, await pickOutputFolder());
      } catch {
        return;
      }
    }
    const pipelineRuns = studio.savedId ? pipelineStore().recordRun(studio.savedId) : undefined;
    await session.start({ folders, pipelineRuns });
  };

  /**
   * Opens a pipeline in this tab and points the address at it: `?pipeline=<id>` for a saved one,
   * plain `/studio` otherwise. The draft is written first, so a reload opens the same pipeline.
   */
  const openInTab = (named: NamedPipeline, savedId: string | null, dirty = false) => {
    draftStore().write({ ...named, savedId, dirty });
    setDialog(null);
    setRecovery(null);
    if ((savedId ?? undefined) !== savedPipelineId) {
      // The page reloads the pipeline from the draft once the address changes.
      void navigate({ to: "/studio", search: { pipeline: savedId ?? undefined } });
      return;
    }
    store.load(named, savedId, { dirty });
    session.refresh();
    requestAnimationFrame(() => void flow.fitView(FIT_VIEW));
  };

  const startNew = () => setDialog(studio.dirty ? "discard" : "templates");

  /** Copies a pipeline link that opens in tool mode, making the tool first when there is none. */
  const shareAsTool = () => {
    store.ensureTool();
    const named = store.named();
    track("tool_page", { action: "share", pinnedCount: named.tool?.pinned.length ?? 0 });
    void share(named);
  };

  const save = (name: string) => {
    let result: SavedPipeline;
    try {
      result = pipelineStore().save({
        ...store.named(),
        id: studio.savedId ?? undefined,
        name,
      });
    } catch (reason) {
      const body = reason instanceof Error ? reason.message : "The pipeline could not be saved.";
      showToast({ body, type: "error", uniqueID: "saved" });
      return;
    }
    store.markSaved(result.id, name);
    track("pipeline_saved", { pipeline: pipelineShape(studio.pipeline, studio.registry) });
    setDialog(null);
    showToast({ body: `Saved “${name}” in this browser.`, uniqueID: "saved" });
    if (savedPipelineId !== result.id) void navigate({ to: "/studio", search: { pipeline: result.id }, replace: true });
  };

  const exportFile = () => {
    const text = exportPipelineFile(store.named());
    downloadBlob(new Blob([text], { type: "application/json" }), pipelineFileName(studio.name));
    track("pipeline_file", {
      action: "export",
      result: "ok",
      nodeCount: studio.pipeline.nodes.length,
    });
  };

  const importFile = async (file: File) => {
    try {
      const imported = importPipelineFile(await file.text(), fileCatalogue);
      openInTab(imported, null);
      track("pipeline_file", {
        action: "import",
        result: "ok",
        nodeCount: imported.pipeline.nodes.length,
      });
    } catch (reason) {
      const message = reason instanceof PipelineFileError ? reason.message : "The file could not be read.";
      showToast({ body: message, type: "error" });
      track("pipeline_file", {
        action: "import",
        result: "error",
        nodeCount: 0,
        errorCode: "invalid_file",
      });
    }
  };

  const estimate = run.estimate;
  const imageCount = `${formatCount(run.sources.length)} image${run.sources.length === 1 ? "" : "s"}`;
  const status = run.running
    ? `Running · ${formatCount(run.stats.finishedItems)} of ${formatCount(run.sources.length)}`
    : run.sources.length === 0
      ? "No images yet"
      : estimate
        ? `${imageCount} · ${describeEstimate(estimate)}`
        : imageCount;
  const downloads = Object.values(run.stats.deliveries).filter((delivery) => delivery.archive);
  const runBlocker =
    run.sources.length === 0
      ? "Add images first: drop them on the canvas."
      : !hasOutput
        ? "Add an Output node first, or nothing is saved."
        : undefined;

  const header = (
    <LayoutHeader hasDivider padding={0}>
      <HStack gap={3} paddingInline={3} paddingBlock={2} vAlign="center" hAlign="between">
        <HStack gap={1} vAlign="center">
          <PipelineName name={studio.name} onRename={(name) => store.rename(name)} />
          <Divider orientation="vertical" />
          <IconButton
            label="Undo"
            tooltip="Undo"
            icon={<Undo2 size={16} />}
            variant="ghost"
            size="sm"
            onClick={() => store.undo()}
            isDisabled={!studio.canUndo}
          />
          <IconButton
            label="Redo"
            tooltip="Redo"
            icon={<Redo2 size={16} />}
            variant="ghost"
            size="sm"
            onClick={() => store.redo()}
            isDisabled={!studio.canRedo}
          />
          <IconButton
            label="New pipeline"
            tooltip="New pipeline"
            icon={<Plus size={16} />}
            variant="ghost"
            size="sm"
            onClick={startNew}
          />
          <IconButton
            label="Save pipeline"
            tooltip={studio.dirty || !studio.savedId ? "Save pipeline" : "Saved in this browser"}
            icon={<Save size={16} />}
            variant="ghost"
            size="sm"
            onClick={() => setDialog("save")}
          />
          <IconButton
            label="Copy pipeline link"
            tooltip="Copy a link that opens this pipeline as a tool"
            icon={<Link2 size={16} />}
            variant="ghost"
            size="sm"
            onClick={() => void share(store.named())}
          />
          {studio.dirty ? <StatusDot variant="warning" label="Unsaved changes" tooltip="Unsaved changes" /> : null}
          <MoreMenu
            label="Pipeline menu"
            size="sm"
            items={[
              { label: "New pipeline…", onClick: startNew },
              { label: "Open saved pipeline…", onClick: () => setDialog("open") },
              { type: "divider" },
              { label: "Import .hexlode file…", onClick: () => importInput.current?.click() },
              { label: "Export .hexlode file", onClick: exportFile },
              {
                label: "Copy pipeline link",
                onClick: () => void share(store.named()),
              },
              { type: "divider" },
              { label: "Tool page…", onClick: () => setDialog("tool") },
              { label: "Share as a tool", onClick: shareAsTool },
              notEmbeddable
                ? { label: notEmbeddable.label, isDisabled: true }
                : { label: "Embed on a website", onClick: () => void embed(store.named()) },
              ...(hasApi ? [{ label: "Publish to the Hub…", onClick: () => setDialog("hub") }] : []),
              ...(studio.savedId
                ? [
                    {
                      label: "Open as pipeline tool",
                      onClick: () =>
                        void navigate({
                          to: "/tools/$pipelineId",
                          params: { pipelineId: studio.savedId as string },
                        }),
                    },
                  ]
                : []),
              { type: "divider" },
              { label: "Autopilot…", onClick: () => void navigate({ to: "/autopilot" }) },
            ]}
          />
          <DescribeBox
            store={store}
            registry={registry}
            isDisabled={run.running}
            onComposed={() => requestAnimationFrame(() => void flow.fitView(FIT_VIEW))}
          />
        </HStack>
        <HStack gap={1} vAlign="center">
          <Text type="supporting" maxLines={1}>
            {status}
          </Text>
          <Divider orientation="vertical" />
          <Popover
            content={<StudioHelp />}
            label="Studio help"
            placement="below"
            alignment="end"
            isOpen={helpOpen}
            onOpenChange={setHelpOpen}
            hasAutoFocus={false}
          >
            <IconButton
              label="Help"
              tooltip="How the Studio works"
              icon={<CircleHelp size={16} />}
              variant="ghost"
              size="sm"
            />
          </Popover>
          <IconButton
            label="Settings"
            tooltip="Settings"
            icon={<Settings size={16} />}
            variant="ghost"
            size="sm"
            onClick={() => setDialog("settings")}
          />
          {!run.running && downloads.length > 0 ? (
            <Button
              label={downloads.length === 1 ? "Download" : `Download ${downloads.length} ZIPs`}
              size="sm"
              icon={<Icon icon={Download} size="sm" />}
              onClick={() => {
                for (const delivery of downloads) downloadDelivery(delivery, "studio");
              }}
            />
          ) : null}
          {run.running ? (
            <Button label="Cancel" size="sm" variant="secondary" onClick={() => runs.cancel()} />
          ) : (
            <Button
              label="Run"
              size="sm"
              icon={<Icon icon={Play} size="sm" />}
              variant="primary"
              tooltip={runBlocker}
              isDisabled={runBlocker !== undefined || run.preparing}
              clickAction={start}
            />
          )}
        </HStack>
      </HStack>
    </LayoutHeader>
  );

  return (
    <>
      <Layout
        height="fill"
        header={header}
        start={
          <LayoutPanel
            width={libraryCollapsed ? LIBRARY_RAIL_WIDTH : LIBRARY_WIDTH}
            hasDivider
            padding={libraryCollapsed ? 2 : 3}
            label="Nodes"
          >
            <NodeLibrary
              registry={studio.registry}
              onAdd={addNode}
              onAddCustom={addCustomNode}
              hasFiles={hasFiles}
              isCollapsed={libraryCollapsed}
              onCollapsedChange={setLibraryCollapsed}
            />
          </LayoutPanel>
        }
        end={
          selected ? (
            <LayoutPanel width={INSPECTOR_WIDTH} hasDivider padding={0} label="Inspector">
              <VStack gap={0}>
                {run.error || previews.error ? (
                  <VStack gap={2} padding={4}>
                    {run.error ? <Banner status="error" title="The run stopped" description={run.error} /> : null}
                    {previews.error ? (
                      <Banner status="warning" title="Preview unavailable" description={previews.error} />
                    ) : null}
                  </VStack>
                ) : null}
                <NodeInspector
                  key={selected.id}
                  session={session}
                  registry={studio.registry}
                  node={selected}
                  run={run}
                  previews={previews}
                  tool={studio.tool}
                  customNodes={studio.customNodes}
                  onClose={() => store.select(null)}
                />
              </VStack>
            </LayoutPanel>
          ) : undefined
        }
        content={
          <LayoutContent padding={0} isScrollable={false} label="Canvas">
            <VStack gap={0} height="100%">
              {run.error && !selected ? (
                <Banner status="error" title="The run stopped" description={run.error} />
              ) : null}
              <span className="relative block min-h-0 flex-1">
                <RunWatchContext value={session.watch}>
                  <StudioCanvas
                    session={session}
                    registry={studio.registry}
                    studio={studio}
                    run={run}
                    previews={previews}
                    nodeRequest={nodeRequest}
                    onAddNode={setNodeRequest}
                    onAddOutput={addOutput}
                  />
                </RunWatchContext>
              </span>
              <ResultsDrawer
                pipeline={studio.pipeline}
                run={run}
                isOpen={resultsOpen && !viewerOpen}
                onOpenChange={(open) => {
                  setResultsOpen(open);
                  if (open) session.viewer.setOpen(false);
                }}
              />
              <SampleStrip session={session} run={run} previews={previews} />
              <ViewerPanel session={session} registry={studio.registry} />
            </VStack>
          </LayoutContent>
        }
      />
      <input
        ref={importInput}
        type="file"
        hidden
        accept=".hexlode,application/json"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
          event.target.value = "";
        }}
      />
      <TemplatePicker
        isOpen={dialog === "templates"}
        onOpenChange={(open) => setDialog(open ? "templates" : null)}
        registry={registry}
        hasSaved={saved.length > 0}
        recovery={recovery}
        onRecover={(draft) => {
          const savedId = draft.savedId && pipelineStore().get(draft.savedId) ? draft.savedId : null;
          openInTab(draft, savedId, true);
        }}
        onDiscardRecovery={() => {
          draftStore().discardRecovery();
          setRecovery(null);
        }}
        onImport={() => importInput.current?.click()}
        onOpenSaved={() => setDialog("open")}
        onChoose={(template) => {
          openInTab(
            {
              name: template.id === "blank" ? "Untitled pipeline" : template.name,
              pipeline: template.pipeline,
            },
            null,
          );
          track("template_chosen", { template: template.id });
        }}
      />
      <AlertDialog
        isOpen={dialog === "discard"}
        onOpenChange={(open) => setDialog(open ? "discard" : null)}
        title="Start a new pipeline?"
        description={`Your unsaved changes to “${studio.name}” will be lost. Save the pipeline first to keep them.`}
        actionLabel="Discard changes"
        onAction={() => setDialog("templates")}
      />
      <SaveDialog
        isOpen={dialog === "save"}
        onOpenChange={(open) => setDialog(open ? "save" : null)}
        name={studio.name}
        onSave={save}
      />
      <OpenDialog
        isOpen={dialog === "open"}
        onOpenChange={(open) => setDialog(open ? "open" : null)}
        pipelines={saved}
        onOpen={(pipeline) => {
          setDialog(null);
          void navigate({ to: "/studio", search: { pipeline: pipeline.id } });
        }}
        onDelete={(pipeline) => pipelineStore().remove(pipeline.id)}
      />
      <SettingsDialog isOpen={dialog === "settings"} onOpenChange={(open) => setDialog(open ? "settings" : null)} />
      <PublishToHubDialog
        isOpen={dialog === "hub"}
        onOpenChange={(open) => setDialog(open ? "hub" : null)}
        pipeline={store.named()}
      />
      <ToolDialog
        isOpen={dialog === "tool"}
        onOpenChange={(open) => setDialog(open ? "tool" : null)}
        name={studio.name}
        pipeline={studio.pipeline}
        tool={studio.tool}
        registry={studio.registry}
        onSave={(changes) => {
          store.describeTool(changes);
          setDialog(null);
        }}
        onShare={(changes) => {
          store.describeTool(changes);
          setDialog(null);
          shareAsTool();
        }}
        onUnpin={(node, setting) => {
          store.togglePin(node, setting);
          const type = studio.pipeline.nodes.find((candidate) => candidate.id === node)?.type;
          if (type) track("tool_pin", { action: "unpin", nodeType: type });
        }}
        onRemove={() => {
          track("tool_page", { action: "remove", pinnedCount: studio.tool?.pinned.length ?? 0 });
          store.removeTool();
          setDialog(null);
        }}
      />
    </>
  );
}

function StudioClient({ savedPipelineId }: { savedPipelineId?: string }) {
  const customNodes = useCustomNodeLoader();
  const session = useController(() => createStudioSession(registry, customNodes));
  const wide = useWideEnough();
  if (!wide) return <NarrowScreen />;
  return (
    <ReactFlowProvider>
      <Studio session={session} savedPipelineId={savedPipelineId} />
    </ReactFlowProvider>
  );
}

export function StudioPage({ savedPipelineId }: { savedPipelineId?: string }) {
  usePageView({ page: "studio" });
  const mounted = useHydrated();
  return (
    <span className="flex min-h-0 flex-1 flex-col">
      {mounted ? (
        <EngineGate>
          <StudioClient savedPipelineId={savedPipelineId} />
        </EngineGate>
      ) : null}
    </span>
  );
}
