import { useEffect, useMemo, useState } from "react";
import { productRegistry } from "@hexlode/core/nodes";
import { SettingsPanel } from "#/features/quick-tools/settings-panels";
import {
  OUTPUT_NODE_ID,
  QUICK_TOOL_DEFINITIONS,
  type QuickTool,
  type QuickToolSettings,
  quickToolPipeline,
} from "#/features/quick-tools/tools";
import { createRunController } from "#/features/runs/run-controller";
import { useController, useImageTray, useRunState } from "#/features/runs/use-run-controller";
import { settingsProblem } from "#/features/tool-workspace/settings-problem";
import { ToolWorkspace } from "#/features/tool-workspace/tool-workspace";
import { ToolPageFrame } from "#/features/tools/tool-page";
import { usePageView } from "#/features/usage/use-page-view";
import { formatCount } from "#/lib/format";

function runLabel(tool: QuickTool, count: number) {
  const images = count === 1 ? "1 image" : `${formatCount(count)} images`;
  if (tool === "strip-metadata") return count > 0 ? `Strip metadata from ${images}` : "Strip metadata";
  const verb = QUICK_TOOL_DEFINITIONS[tool].title;
  return count > 0 ? `${verb} ${images}` : verb;
}

function QuickToolSteps<T extends QuickTool>({ tool }: { tool: T }) {
  const definition = QUICK_TOOL_DEFINITIONS[tool];
  const [settings, setSettings] = useState<QuickToolSettings[T]>(definition.defaults as QuickToolSettings[T]);
  const controller = useController(() =>
    createRunController({
      registry: productRegistry,
      surface: "quick-tool",
      tool,
      outputNodeId: OUTPUT_NODE_ID,
    }),
  );
  const state = useRunState(controller);
  const pipeline = useMemo(() => quickToolPipeline(tool, settings), [tool, settings]);
  const invalid = settingsProblem(pipeline);
  useEffect(() => {
    if (!invalid) void controller.setPipeline(pipeline);
  }, [controller, pipeline, invalid]);
  useImageTray(controller);

  return (
    <ToolWorkspace
      controller={controller}
      state={state}
      pipeline={pipeline}
      outputNodeId={OUTPUT_NODE_ID}
      surface="quick-tool"
      blockedReason={invalid}
      runLabel={runLabel(tool, state.sources.length)}
    >
      <SettingsPanel tool={tool} value={settings} onChange={setSettings} isDisabled={state.running} />
    </ToolWorkspace>
  );
}

export function QuickToolPage<T extends QuickTool>({ tool }: { tool: T }) {
  const definition = QUICK_TOOL_DEFINITIONS[tool];
  usePageView({ page: "quick-tool", tool });

  return (
    <ToolPageFrame tool={tool} title={definition.heading} description={definition.description}>
      <QuickToolSteps key={tool} tool={tool} />
    </ToolPageFrame>
  );
}
