import { QUICK_TOOL_DEFINITIONS } from "#/features/quick-tools/tools";

/** The Studio fills the window, a tool page spans a wide window, and other pages keep a column. */
export type PageShape = "studio" | "tool" | "column";

const QUICK_TOOL_PATHS = new Set(Object.values(QUICK_TOOL_DEFINITIONS).map((tool) => tool.path));

/** The shape of the page at a path, which the top bar and the footer line up with. */
export function pageShape(pathname: string): PageShape {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/studio") return "studio";
  return path.startsWith("/tools/") || QUICK_TOOL_PATHS.has(path) ? "tool" : "column";
}
