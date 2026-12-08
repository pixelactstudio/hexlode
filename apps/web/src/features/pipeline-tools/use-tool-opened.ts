import { useEffect } from "react";

import type { PipelineTool } from "@hexlode/format";

import { track } from "#/features/usage/usage";

/** Counts one opening of a pipeline in tool mode, from a link or a saved pipeline. */
export function useToolOpened(tool: PipelineTool | undefined, source: "link" | "saved") {
  const pinnedCount = tool?.pinned.length;
  useEffect(() => {
    if (pinnedCount !== undefined) track("tool_page", { action: "open", pinnedCount, source });
  }, [pinnedCount, source]);
}
