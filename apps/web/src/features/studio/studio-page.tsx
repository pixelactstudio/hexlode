import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { Divider } from "@astryxdesign/core/Divider";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent, LayoutHeader, LayoutPanel } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { Popover } from "@astryxdesign/core/Popover";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { useToast } from "@astryxdesign/core/Toast";
import { useNavigate } from "@tanstack/react-router";
import { type ReactFlowInstance, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { CircleHelp, Download, LayoutTemplate, Link2, Redo2, Save, Settings, Undo2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { FolderTarget } from "@hexlode/host-browser";
import { pickOutputFolder } from "#/features/image-input/folder";
import { productRegistry } from "@hexlode/core/nodes";
import { downloadPipelineFile, useSharePipeline } from "#/features/pipeline-tools/use-share-pipeline";
import { draftStore, type RecoverableDraft } from "#/features/pipelines/draft";
import { importPipelineFile, type NamedPipeline, PipelineFileError, MAX_PIPELINE_NAME_LENGTH } from "@hexlode/format";
import { openingAt } from "#/features/pipelines/opening";
import { pipelineStore } from "#/features/pipelines/storage";
import { NEW_PIPELINE } from "#/features/pipelines/templates";
import type { SavedPipeline } from "#/features/pipelines/types";
import { QUICK_TOOL_GROUPS } from "#/features/quick-tools/tool-ui";
import { QUICK_TOOL_DEFINITIONS } from "#/features/quick-tools/tools";
import { EngineGate } from "#/features/runs/engine-unavailable";
import { useController, useImageTray, useRunState } from "#/features/runs/use-run-controller";
import {
  DRAFT_SAVE_DELAY_MS,
  FIT_VIEW,
  GRID_STEP,
  INSERT_GAP,
  INSPECTOR_WIDTH,
  LAYOUT_NODE_HEIGHT,
  LIBRARY_RAIL_WIDTH,
  LIBRARY_WIDTH,
  PANEL_FADE_SECONDS,
  PANEL_SPRING,
  STUDIO_MIN_WIDTH,
} from "#/features/studio/constants";
import { isForSomethingElse } from "#/features/studio/keyboard";
import { NodeInspector } from "#/features/studio/node-inspector";
import { NodeLibrary } from "#/features/studio/node-library";
import { PipelineName } from "#/features/studio/pipeline-name";
import { NODE_WIDTH } from "#/features/studio/pipeline-node";
import { ResultsDrawer } from "#/features/studio/results-drawer";
import { RunWatchContext } from "#/features/studio/run-watch-context";
import { SampleStrip } from "#/features/studio/sample-strip-view";
import { type AddNodeRequest, StudioCanvas } from "#/features/studio/studio-canvas";
import {
  OpenDialog,
  SaveConflictDialog,
  SaveDialog,
  SettingsDialog,
  StudioHelp,
  TemplatePicker,
} from "#/features/studio/studio-dialogs";
import { ToolDialog } from "#/features/studio/tool-dialog";
import { embedProblem } from "#/features/studio/embed-snippet";
import { EmbedDialog } from "#/features/studio/embed-dialog";
import { createStudioSession, type StudioSession } from "#/features/studio/studio-session";
import { ViewerPanel } from "#/features/studio/viewer-panel";
import { pipelineShape } from "#/features/usage/pipeline-shape";
import { track } from "#/features/usage/usage";
import { usePageView } from "#/features/usage/use-page-view";
import { useHydrated } from "#/lib/browser-value";

const registry = productRegistry;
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

/** What the Studio shows at an address, from this browser's drafts and saved pipelines. */
function openingFor(savedPipelineId: string | undefined, store: StudioSession["store"]) {
  return openingAt(savedPipelineId, {
    drafts: draftStore(),
    pipelines: pipelineStore(),
    hasPipeline: store.getState().pipeline.nodes.length > 0,
  });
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
  const navigate = useNavigate();
  const importInput = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<
    "templates" | "discard" | "save" | "open" | "settings" | "tool" | "embed" | null
  >(null);
  /** Unsaved changes from another tab, offered when this tab starts without a pipeline. */
  const [recovery, setRecovery] = useState<RecoverableDraft | null>(null);
  /** The name a save waits under while the user says what to do with another tab's version. */
  const [conflict, setConflict] = useState<string | null>(null);
  const [nodeRequest, setNodeRequest] = useState<AddNodeRequest | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);
  const spring = useReducedMotion() ? { duration: 0 } : PANEL_SPRING;

  // An address with nothing to open may offer the templates, and any unsaved changes from another
  // tab. The effect below puts the pipeline on the canvas.
  const [addressSeen, setAddressSeen] = useState<{ id: string | undefined } | null>(null);
  if (addressSeen === null || addressSeen.id !== savedPipelineId) {
    setAddressSeen({ id: savedPipelineId });
    if (!keepsPipeline(store, savedPipelineId)) {
      const { offerTemplates, recovery: found } = openingFor(savedPipelineId, store);
      if (offerTemplates) {
        setRecovery(found);
        setDialog("templates");
      }
    }
  }

  useEffect(() => {
    if (keepsPipeline(store, savedPipelineId)) return;
    const { load } = openingFor(savedPipelineId, store);
    if (load) {
      store.load(load, load.savedId, { dirty: load.dirty, savedAt: load.savedAt });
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
      const { savedId, savedAt, dirty } = store.getState();
      draftStore().keep({ ...store.named(), savedId, savedAt, dirty });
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
        track("node_added", { nodeType: type, method });
        if (added.check.status === "refused") {
          showToast({ body: added.check.message, type: "error", uniqueID: "connection" });
        }
      }
      return;
    }
    // An Output added from the canvas hint keeps its place; a pick from the library may join the chain.
    const id = request
      ? store.addNode(type, position)
      : store.addFromLibrary(type, position, {
          defaultSize: { width: NODE_WIDTH, height: LAYOUT_NODE_HEIGHT },
          gap: INSERT_GAP,
          grid: GRID_STEP,
        });
    if (id) track("node_added", { nodeType: type, method });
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

  const hasResults = !run.running && Object.keys(run.stats.deliveries).length > 0;
  const showsResults = hasResults && resultsOpen && !viewerOpen;
  // A change to the pipeline drops the results, and the Viewer they folded comes back.
  useEffect(() => {
    if (!hasResults && !run.running) session.viewer.unfold();
  }, [hasResults, run.running, session]);
  const selected = studio.pipeline.nodes.find((node) => node.id === studio.selectedNodeId);
  const hasFiles = studio.pipeline.nodes.some((node) => node.type === "files");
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
  const openInTab = (named: NamedPipeline & { savedAt?: number }, savedId: string | null, dirty = false) => {
    draftStore().write({ ...named, savedId, dirty });
    setDialog(null);
    setRecovery(null);
    if ((savedId ?? undefined) !== savedPipelineId) {
      // The page reloads the pipeline from the draft once the address changes.
      void navigate({ to: "/studio", search: { pipeline: savedId ?? undefined } });
      return;
    }
    store.load(named, savedId, { dirty, savedAt: named.savedAt });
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

  /** Saves over `id`, or as a new pipeline without one. */
  const write = (name: string, id: string | undefined) => {
    let result: SavedPipeline;
    try {
      result = pipelineStore().save({ ...store.named(), id, name });
    } catch (reason) {
      const body = reason instanceof Error ? reason.message : "The pipeline could not be saved.";
      showToast({ body, type: "error", uniqueID: "saved" });
      return;
    }
    store.markSaved(result.id, name, result.updatedAt);
    track("pipeline_saved", { pipeline: pipelineShape(studio.pipeline, registry) });
    setDialog(null);
    showToast({ body: `Saved “${name}” in this browser.`, uniqueID: "saved" });
    if (savedPipelineId !== result.id) void navigate({ to: "/studio", search: { pipeline: result.id }, replace: true });
  };

  /** Asks first when the stored pipeline was saved again after this tab opened it. */
  const save = (name: string) => {
    const stored = studio.savedId ? pipelineStore().get(studio.savedId) : undefined;
    if (stored && studio.savedAt !== undefined && stored.updatedAt !== studio.savedAt) {
      setConflict(name);
      setDialog(null);
      return;
    }
    write(name, studio.savedId ?? undefined);
  };

  const downloadFile = () => downloadPipelineFile(store.named());

  const importFile = async (file: File) => {
    try {
      const imported = importPipelineFile(await file.text());
      // Files cannot be added to a canvas, so without one the pipeline could never run.
      if (!imported.pipeline.nodes.some((node) => node.type === "files")) {
        throw new PipelineFileError(
          "This pipeline has no Files node, so it could never run. It was not imported.",
          "missing_node",
        );
      }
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

  const header = (
    <LayoutHeader hasDivider padding={0}>
      <HStack gap={3} paddingInline={3} paddingBlock={2} vAlign="center" hAlign="between">
        <HStack gap={1} vAlign="center">
          <MoreMenu
            label="Pipeline menu"
            size="sm"
            items={[
              { label: "New pipeline…", onClick: startNew },
              { label: "Open saved pipeline…", onClick: () => setDialog("open") },
              { label: "Save in this browser…", onClick: () => setDialog("save") },
              { type: "divider" },
              { label: "Import .hexlode file…", onClick: () => importInput.current?.click() },
              { label: "Download .hexlode file", onClick: downloadFile },
              { type: "divider" },
              { label: "Autopilot…", onClick: () => void navigate({ to: "/autopilot" }) },
            ]}
          />
          <PipelineName name={studio.name} onRename={(name) => store.rename(name)} />
          {studio.dirty ? <StatusDot variant="warning" label="Unsaved changes" tooltip="Unsaved changes" /> : null}
          <Button
            label="Templates"
            size="sm"
            variant="ghost"
            icon={<Icon icon={LayoutTemplate} size="sm" />}
            tooltip="Start from a template"
            onClick={startNew}
          />
        </HStack>
        <HStack gap={1} vAlign="center">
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
          <Divider orientation="vertical" />
          <DropdownMenu
            button={{
              label: "Save",
              size: "sm",
              variant: "ghost",
              icon: <Icon icon={Save} size="sm" />,
              tooltip: studio.dirty || !studio.savedId ? "Save or download" : "Saved in this browser",
            }}
            menuWidth={240}
            placement="below"
            items={[
              { label: "Save in this browser", icon: Save, onClick: () => setDialog("save") },
              { label: "Download .hexlode file", icon: Download, onClick: downloadFile },
            ]}
          />
          <DropdownMenu
            button={{ label: "Share", size: "sm", variant: "secondary", icon: <Icon icon={Link2} size="sm" /> }}
            menuWidth={240}
            placement="below"
            items={[
              { label: "Copy pipeline link", onClick: () => void share(store.named()) },
              { label: "Download .hexlode file", onClick: downloadFile },
              { type: "divider" },
              { label: "Share as a tool", onClick: shareAsTool },
              { label: "Tool page…", onClick: () => setDialog("tool") },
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
              notEmbeddable
                ? { label: notEmbeddable.label, isDisabled: true }
                : { label: "Embed on a website", onClick: () => setDialog("embed") },
            ]}
          />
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
          <motion.div
            className="flex shrink-0"
            initial={false}
            animate={{ width: libraryCollapsed ? LIBRARY_RAIL_WIDTH : LIBRARY_WIDTH }}
            transition={spring}
          >
            <LayoutPanel width="100%" hasDivider padding={0} isScrollable={false} label="Nodes">
              <NodeLibrary
                registry={registry}
                onAdd={addNode}
                hasFiles={hasFiles}
                isCollapsed={libraryCollapsed}
                onCollapsedChange={setLibraryCollapsed}
              />
            </LayoutPanel>
          </motion.div>
        }
        end={
          // While it slides out, the panel keeps showing the node it had.
          <AnimatePresence initial={false}>
            {selected ? (
              <motion.div
                key="inspector"
                className="flex shrink-0 overflow-hidden"
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: INSPECTOR_WIDTH, opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={spring}
              >
                <LayoutPanel width={INSPECTOR_WIDTH} hasDivider padding={0} isScrollable={false} label="Inspector">
                  <span className="flex h-full flex-col">
                    {run.error || previews.error ? (
                      <span className="block shrink-0">
                        <VStack gap={2} padding={4}>
                          {run.error ? <Banner status="error" title="The run stopped" description={run.error} /> : null}
                          {previews.error ? (
                            <Banner status="warning" title="Preview unavailable" description={previews.error} />
                          ) : null}
                        </VStack>
                      </span>
                    ) : null}
                    <motion.div
                      key={selected.id}
                      className="min-h-0 flex-1"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: PANEL_FADE_SECONDS }}
                    >
                      <NodeInspector
                        session={session}
                        registry={registry}
                        node={selected}
                        run={run}
                        previews={previews}
                        tool={studio.tool}
                        onClose={() => store.select(null)}
                      />
                    </motion.div>
                  </span>
                </LayoutPanel>
              </motion.div>
            ) : null}
          </AnimatePresence>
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
                    registry={registry}
                    studio={studio}
                    run={run}
                    previews={previews}
                    nodeRequest={nodeRequest}
                    onAddNode={setNodeRequest}
                    onAddOutput={addOutput}
                    onRun={start}
                  />
                </RunWatchContext>
              </span>
              <ResultsDrawer
                pipeline={studio.pipeline}
                run={run}
                isOpen={showsResults}
                onOpenChange={(open) => {
                  setResultsOpen(open);
                  if (open) session.viewer.fold();
                  else session.viewer.unfold();
                }}
              />
              {/* Results take the strip's room: with both, a laptop has little canvas left. */}
              {showsResults ? null : <SampleStrip session={session} run={run} previews={previews} />}
              <ViewerPanel session={session} registry={registry} />
            </VStack>
          </LayoutContent>
        }
      />
      <input
        ref={importInput}
        type="file"
        hidden
        accept=".hexlode,.json,application/json"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
          event.target.value = "";
        }}
      />
      {/* Mounted while closed too, so closing gives the focus back to what opened it. */}
      <EmbedDialog
        isOpen={dialog === "embed"}
        onOpenChange={(open) => setDialog(open ? "embed" : null)}
        named={store.named()}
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
            template.id === "blank" ? NEW_PIPELINE : { name: template.name, pipeline: template.pipeline },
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
      <SaveConflictDialog
        isOpen={conflict !== null}
        onOpenChange={(open) => !open && setConflict(null)}
        onReplace={() => {
          write(conflict ?? studio.name, studio.savedId ?? undefined);
          setConflict(null);
        }}
        onCopy={() => {
          write(`${conflict ?? studio.name} (copy)`.slice(0, MAX_PIPELINE_NAME_LENGTH), undefined);
          setConflict(null);
        }}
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
      <ToolDialog
        isOpen={dialog === "tool"}
        onOpenChange={(open) => setDialog(open ? "tool" : null)}
        name={studio.name}
        pipeline={studio.pipeline}
        tool={studio.tool}
        registry={registry}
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
  const session = useController(() => createStudioSession(registry));
  useImageTray(session.runs);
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
