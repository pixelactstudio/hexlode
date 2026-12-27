import { QUICK_TOOL_DEFINITIONS } from "#/features/quick-tools/tools";

/**
 * The Studio fills the window, a tool page spans a wide window, the docs have a sidebar on each
 * side, and other pages keep a column.
 */
export type PageShape = "studio" | "tool" | "docs" | "column";

const QUICK_TOOL_PATHS = new Set(Object.values(QUICK_TOOL_DEFINITIONS).map((tool) => tool.path));

/** How wide the top bar and the footer are, to line up with the page. */
export const SHAPE_WIDTHS: Record<PageShape, string> = {
  studio: "",
  tool: "mx-auto w-full max-w-[1800px]",
  // The docs layout's own width.
  docs: "mx-auto w-full max-w-[97rem]",
  column: "mx-auto w-full max-w-[calc(1080px_+_48px)]",
};

/** The shape of the page at a path, which the top bar and the footer line up with. */
export function pageShape(pathname: string): PageShape {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/studio") return "studio";
  if (path === "/docs" || path.startsWith("/docs/")) return "docs";
  return path.startsWith("/tools/") || QUICK_TOOL_PATHS.has(path) ? "tool" : "column";
}
