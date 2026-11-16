import { VStack } from '@astryxdesign/core/Stack'
import { useEffect, useState } from 'react'
import { productRegistry } from '#/features/nodes/registry'
import { SettingsPanel } from '#/features/quick-tools/settings-panels'
import {
  OUTPUT_NODE_ID,
  QUICK_TOOL_DEFINITIONS,
  type QuickTool,
  type QuickToolSettings,
  quickToolPipeline,
} from '#/features/quick-tools/tools'
import { createRunController } from '#/features/runs/run-controller'
import { FilesSection, ResultsSection, RunSection, ToolPanel } from '#/features/runs/run-panel'
import { useController, useRunState } from '#/features/runs/use-run-controller'
import { ToolColumns, ToolPageFrame } from '#/features/tools/tool-page'
import { track } from '#/features/usage/usage'
import { usePageView } from '#/features/usage/use-page-view'
import { formatCount } from '#/lib/format'

function runLabel(tool: QuickTool, count: number) {
  const images = count === 1 ? '1 image' : `${formatCount(count)} images`
  if (tool === 'strip-metadata')
    return count > 0 ? `Strip metadata from ${images}` : 'Strip metadata'
  const verb = QUICK_TOOL_DEFINITIONS[tool].title
  return count > 0 ? `${verb} ${images}` : verb
}

function QuickToolSteps<T extends QuickTool>({ tool }: { tool: T }) {
  const definition = QUICK_TOOL_DEFINITIONS[tool]
  const [settings, setSettings] = useState<QuickToolSettings[T]>(
    definition.defaults as QuickToolSettings[T],
  )
  const controller = useController(() =>
    createRunController({
      registry: productRegistry,
      surface: 'quick-tool',
      tool,
      outputNodeId: OUTPUT_NODE_ID,
    }),
  )
  const state = useRunState(controller)
  useEffect(() => {
    void controller.setPipeline(quickToolPipeline(tool, settings))
  }, [controller, tool, settings])

  return (
    <VStack gap={8}>
      <ToolColumns
        start={<FilesSection controller={controller} state={state} />}
        end={
          <ToolPanel
            title="Settings"
            footer={
              <RunSection
                controller={controller}
                state={state}
                outputNodeId={OUTPUT_NODE_ID}
                surface="quick-tool"
                runLabel={runLabel(tool, state.sources.length)}
              />
            }
          >
            <SettingsPanel
              tool={tool}
              value={settings}
              onChange={setSettings}
              isDisabled={state.running}
            />
          </ToolPanel>
        }
      />
      <ResultsSection state={state} />
    </VStack>
  )
}

export function QuickToolPage<T extends QuickTool>({ tool }: { tool: T }) {
  const definition = QUICK_TOOL_DEFINITIONS[tool]
  usePageView({ page: 'quick-tool', tool })
  useEffect(() => track('quick_tool_opened', { tool }), [tool])

  return (
    <ToolPageFrame title={definition.heading} description={definition.description}>
      <QuickToolSteps key={tool} tool={tool} />
    </ToolPageFrame>
  )
}
