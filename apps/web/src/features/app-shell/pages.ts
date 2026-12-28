import { QUICK_TOOL_DEFINITIONS } from "#/features/quick-tools/tools";

/**
 * The Studio fills the window and has no footer, and a tool page belongs to no link of the top bar.
 * The app shell is prerendered for a tool, so its shape is told apart from the other pages'.
 */
export type PageShape = "studio" | "tool" | "page";

const QUICK_TOOL_PATHS = new Set(Object.values(QUICK_TOOL_DEFINITIONS).map((tool) => tool.path));

/** The shape of the page at a path. */
export function pageShape(pathname: string): PageShape {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/studio") return "studio";
  return path.startsWith("/tools/") || QUICK_TOOL_PATHS.has(path) ? "tool" : "page";
}
