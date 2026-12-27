import type { AnyNodeDefinition, PipelineNode } from "./types.ts";

/** What can travel along a pipeline's connections. The format owns it, since its checker needs it too. */
export {
  analysePipeline,
  checkConnection,
  type ConnectionCandidate,
  type ConnectionCheck,
  filesAccepts,
  type PipelineAnalysis,
} from "@hexlode/format";

export function settingsOf(definition: AnyNodeDefinition, node: PipelineNode) {
  return definition.parseSettings(node.settings);
}
