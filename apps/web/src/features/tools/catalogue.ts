/** Every tool Hexlode ships, as one list: the quick tools and the built-in tools. */
import { BUILT_IN_TOOL_ICONS } from "#/features/built-in-tools/tool-ui";
import { BUILT_IN_TOOLS } from "#/features/built-in-tools/tools";
import { QUICK_TOOL_ICONS } from "#/features/quick-tools/tool-ui";
import { QUICK_TOOL_DEFINITIONS, type QuickTool } from "#/features/quick-tools/tools";
import { TOOL_GROUPS } from "#/features/tools/constants";
import type { ToolEntry, ToolGroup, ToolId } from "#/features/tools/types";

const toneOf = (id: ToolId) => TOOL_GROUPS.find((group) => group.tools.includes(id))?.tone ?? "gray";

export function toolEntries(): ToolEntry[] {
  const quick = (Object.keys(QUICK_TOOL_DEFINITIONS) as QuickTool[]).map((id) => {
    const definition = QUICK_TOOL_DEFINITIONS[id];
    return {
      id,
      name: definition.title,
      summary: definition.summary,
      href: definition.path,
      icon: QUICK_TOOL_ICONS[id],
      tone: toneOf(id),
    };
  });
  const builtIn = BUILT_IN_TOOLS.map((tool) => ({
    id: tool.slug,
    name: tool.name,
    summary: tool.summary,
    href: `/tools/${tool.slug}`,
    icon: BUILT_IN_TOOL_ICONS[tool.slug],
    tone: toneOf(tool.slug),
  }));
  return [...quick, ...builtIn];
}

/** One tool as the tools list shows it. */
export function toolEntry(id: ToolId) {
  return toolEntries().find((entry) => entry.id === id);
}

/** The tools list's groups with their entries, in the order the home page shows them. */
export function groupedTools(): { group: ToolGroup; entries: ToolEntry[] }[] {
  const byId = new Map<ToolId, ToolEntry>(toolEntries().map((entry) => [entry.id, entry]));
  return TOOL_GROUPS.map((group) => ({
    group,
    entries: group.tools.flatMap((id) => byId.get(id) ?? []),
  }));
}
