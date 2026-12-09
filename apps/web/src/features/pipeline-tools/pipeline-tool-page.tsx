import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore } from "react";

import { useIsApiConfigured } from "#/features/api/api-context";
import { PageColumn } from "#/features/app-shell/page-column";
import {
  type Pipeline,
  type PipelineRequirements,
  type PipelineTool,
  validatePipeline,
  validateRequirements,
} from "@hexlode/format";
import { productRegistry } from "@hexlode/core/nodes";
import { withCustomNodeTypes } from "#/features/custom-nodes/registry";
import { useCustomNodeLoader } from "#/features/custom-nodes/use-custom-nodes";
import { PublishToHubDialog } from "#/features/hub/publish-to-hub-dialog";
import { PinnedFields } from "#/features/pipeline-tools/pinned-fields";
import { toolFields, withPinnedValue } from "#/features/pipeline-tools/pins";
import { useSharePipeline } from "#/features/pipeline-tools/use-share-pipeline";
import { useToolOpened } from "#/features/pipeline-tools/use-tool-opened";
import { pipelineStore } from "#/features/pipelines/storage";
import { createRunController, type Surface } from "#/features/runs/run-controller";
import { FilesSection, ResultsSection, RunSection, ToolPanel } from "#/features/runs/run-panel";
import { useController, useRunState } from "#/features/runs/use-run-controller";
import { NodeSettings } from "#/features/studio/node-settings";
import { PipelineSteps } from "#/features/studio/pipeline-steps";
import { ToolColumns, ToolPageFrame } from "#/features/tools/tool-page";
import { usePageView } from "#/features/usage/use-page-view";
import { useHydrated } from "#/lib/browser-value";

/** Built-in nodes, and custom nodes as unloaded ones: their modules load when a run starts. */
const fileCatalogue = withCustomNodeTypes(productRegistry);

function outputsOf(pipeline: Pipeline) {
  return pipeline.nodes.filter((node) => node.type === "output");
}

/** Merges settings changes into one node, keeping the pipeline valid. */
function withSettings(pipeline: Pipeline, nodeId: string, changes: Record<string, unknown>) {
  return {
    ...pipeline,
    nodes: pipeline.nodes.map((node) => {
      if (node.id !== nodeId) return node;
      const merged = { ...node.settings, ...changes };
      try {
        productRegistry.get(node.type)?.parseSettings(merged);
      } catch {
        return node;
      }
      return { ...node, settings: merged };
    }),
  };
}

/** The settings of the nodes a tool lets people change, one form per node. */
function AdjustableSettings({
  pipeline,
  nodeIds,
  onChange,
  isDisabled,
}: {
  pipeline: Pipeline;
  nodeIds: readonly string[];
  onChange: (nodeId: string, changes: Record<string, unknown>) => void;
  isDisabled: boolean;
}) {
  return nodeIds.map((nodeId) => {
    const node = pipeline.nodes.find((candidate) => candidate.id === nodeId);
    const definition = node && productRegistry.get(node.type);
    if (!node || !definition) return null;
    return (
      <VStack key={nodeId} gap={4}>
        <Divider />
        <Text type="label" weight="semibold">
          {definition.label}
        </Text>
        <NodeSettings
          definition={definition}
          settings={definition.parseSettings(node.settings)}
          onChange={(changes) => onChange(nodeId, changes)}
          isDisabled={isDisabled}
        />
      </VStack>
    );
  });
}

/**
 * The body of every pipeline tool page: images on the left, the pipeline's steps, any settings the
 * tool lets people change and the run button on the right, the results below. In tool mode, given
 * the pipeline's `tool`, the right shows only its pinned settings; changes to them last for this
 * page and are never saved.
 */
export function PipelineToolBody({
  pipeline,
  tool,
  requires,
  surface = "pipeline-tool",
  builtInTool,
  adjustable = [],
  countRun,
  problem,
  onPipelineChange,
}: {
  pipeline: Pipeline;
  tool?: PipelineTool;
  /** The custom nodes the pipeline's file lists; each is loaded and checked before a run. */
  requires?: PipelineRequirements;
  surface?: Exclude<Surface, "studio" | "quick-tool" | "autopilot">;
  builtInTool?: string;
  /** Ids of the nodes whose settings the page shows. */
  adjustable?: readonly string[];
  countRun?: () => number | undefined;
  /** What still has to be set before the pipeline can run, or null when it is ready. */
  problem?: (pipeline: Pipeline) => string | null;
  /** Called with the pipeline as the page's settings change it. */
  onPipelineChange?: (pipeline: Pipeline) => void;
}) {
  const [current, setCurrent] = useState(pipeline);
  // A new pipeline from the parent replaces the page's changes.
  const [given, setGiven] = useState(pipeline);
  if (pipeline !== given) {
    setGiven(pipeline);
    setCurrent(pipeline);
  }
  useEffect(() => onPipelineChange?.(current), [current, onPipelineChange]);
  const outputs = outputsOf(current);
  const outputId = outputs[0]?.id ?? "output";
  const customNodes = useCustomNodeLoader();
  const controller = useController(() =>
    createRunController({
      registry: productRegistry,
      surface,
      builtInTool,
      outputNodeId: outputId,
      customNodes,
    }),
  );
  const state = useRunState(controller);
  useEffect(() => {
    void controller.setPipeline(current, requires);
  }, [controller, current, requires]);
  const count = state.sources.length;

  if (outputs.length === 0) {
    return (
      <EmptyState
        title="This pipeline has no Output node"
        description="Add an Output node in the Studio to get files out of it."
        isCompact
      />
    );
  }
  return (
    <VStack gap={8}>
      <ToolColumns
        start={<FilesSection controller={controller} state={state} />}
        end={
          <ToolPanel
            title={tool ? "Settings" : adjustable.length > 0 ? "Steps and settings" : "Steps"}
            footer={
              <RunSection
                controller={controller}
                state={state}
                outputNodeId={outputId}
                surface={surface}
                countRun={countRun}
                blockedReason={problem?.(current) ?? null}
                runLabel={count > 0 ? `Run on ${count} image${count === 1 ? "" : "s"}` : "Run"}
              />
            }
          >
            {tool ? (
              <ToolSettings pipeline={current} tool={tool} onChange={setCurrent} isDisabled={state.running} />
            ) : (
              <VStack gap={4}>
                <PipelineSteps pipeline={current} registry={fileCatalogue} />
                <AdjustableSettings
                  pipeline={current}
                  nodeIds={adjustable}
                  onChange={(nodeId, changes) => setCurrent((previous) => withSettings(previous, nodeId, changes))}
                  isDisabled={state.running}
                />
              </VStack>
            )}
          </ToolPanel>
        }
      />
      <ResultsSection state={state} />
    </VStack>
  );
}

/** The pinned settings of a tool, changing the pipeline this page runs. */
function ToolSettings({
  pipeline,
  tool,
  onChange,
  isDisabled,
}: {
  pipeline: Pipeline;
  tool: PipelineTool;
  onChange: (update: (previous: Pipeline) => Pipeline) => void;
  isDisabled: boolean;
}) {
  const fields = toolFields({ name: tool.title, pipeline, tool }, productRegistry);
  if (fields.length === 0) return <Text type="supporting">This tool has no settings to change.</Text>;
  return (
    <PinnedFields
      fields={fields}
      onChange={(pin, value, child) =>
        onChange((previous) => withPinnedValue(previous, productRegistry, pin, value, child))
      }
      isDisabled={isDisabled}
    />
  );
}

export function Missing({ title, description }: { title: string; description: string }) {
  return (
    <PageColumn>
      <EmptyState title={title} description={description} />
    </PageColumn>
  );
}

/**
 * Why a pipeline cannot run in this version of Hexlode, or null when it can. A custom node only
 * has to be listed here; its module is loaded and checked when a run starts.
 */
function pipelineProblem(pipeline: Pipeline, requires?: PipelineRequirements) {
  try {
    validateRequirements(pipeline, requires);
    validatePipeline(pipeline, fileCatalogue);
    return null;
  } catch (reason) {
    return reason instanceof Error ? reason.message : "This pipeline cannot run.";
  }
}

/** A pipeline saved in this browser, opened as a tool at `/tools/<id>`. */
export function PipelineToolPage({ pipelineId }: { pipelineId: string }) {
  usePageView({ page: "pipeline-tool" });
  const navigate = useNavigate();
  const share = useSharePipeline();
  const hasApi = useIsApiConfigured();
  const [publishing, setPublishing] = useState(false);
  const store = pipelineStore();
  const mounted = useHydrated();
  const saved = useSyncExternalStore(
    store.subscribe,
    () => store.get(pipelineId),
    () => undefined,
  );
  useToolOpened(mounted ? saved?.tool : undefined, "saved");
  if (!mounted) return null;
  if (!saved) {
    return (
      <Missing
        title="Pipeline not found"
        description="It may have been deleted, or saved in another browser. Saved pipelines live in the browser that saved them."
      />
    );
  }
  const problem = pipelineProblem(saved.pipeline, saved.requires);
  if (problem) return <Missing title="This pipeline cannot run" description={problem} />;
  if (saved.tool) {
    return (
      <ToolPageFrame
        title={saved.tool.title}
        description={saved.tool.description}
        actions={
          <Button
            label="Open in the Studio"
            size="sm"
            variant="ghost"
            onClick={() => void navigate({ to: "/studio", search: { pipeline: saved.id } })}
          />
        }
      >
        <PipelineToolBody
          pipeline={saved.pipeline}
          tool={saved.tool}
          requires={saved.requires}
          countRun={() => pipelineStore().recordRun(saved.id)}
        />
      </ToolPageFrame>
    );
  }
  return (
    <>
      <ToolPageFrame
        title={saved.name}
        description="A pipeline saved in this browser, ready for new images."
        actions={
          <HStack gap={1} vAlign="center">
            <Button
              label="Edit in the Studio"
              size="sm"
              variant="ghost"
              onClick={() => void navigate({ to: "/studio", search: { pipeline: saved.id } })}
            />
            <Button label="Copy link" size="sm" variant="ghost" onClick={() => void share(saved)} />
            {hasApi ? (
              <Button label="Publish to the Hub" size="sm" variant="ghost" onClick={() => setPublishing(true)} />
            ) : null}
          </HStack>
        }
      >
        <PipelineToolBody
          pipeline={saved.pipeline}
          requires={saved.requires}
          countRun={() => pipelineStore().recordRun(saved.id)}
        />
      </ToolPageFrame>
      {hasApi ? <PublishToHubDialog isOpen={publishing} onOpenChange={setPublishing} pipeline={saved} /> : null}
    </>
  );
}
