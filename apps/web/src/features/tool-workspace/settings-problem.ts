import { productRegistry } from "@hexlode/core/nodes";
import type { Pipeline } from "@hexlode/format";

/** Says so when a setting is outside what its node allows, in place of the parser's own report. */
export function settingsProblem(pipeline: Pipeline) {
  try {
    for (const node of pipeline.nodes) productRegistry.get(node.type)?.parseSettings(node.settings);
    return null;
  } catch {
    return "A number in the settings is outside its allowed range.";
  }
}
