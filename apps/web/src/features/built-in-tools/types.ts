import type { Pipeline } from "@hexlode/format";

/** Every built-in tool's slug, as in `/tools/<slug>`. */
export type BuiltInToolSlug =
  | "heic-to-jpg"
  | "webp-to-jpg"
  | "jpg-to-pdf"
  | "watermark-photos"
  | "add-logo-to-photos";

/** A pipeline tool that ships with Hexlode, on its own page. */
export interface BuiltInTool {
  slug: BuiltInToolSlug;
  /** A few words for menus and the home page. */
  name: string;
  /** One short line for the tools list. */
  summary: string;
  /** The page's main heading, in the words people search for. */
  heading: string;
  /** One sentence for the page, under the heading. */
  description: string;
  /**
   * Why this job earns a page: who does it, how often, and what Hexlode does better than a single
   * quick tool. For maintainers; the page does not show it.
   */
  reason: string;
  pipeline: Pipeline;
  /** Ids of the nodes whose settings the page shows, in order. */
  adjustable?: readonly string[];
  /** What still has to be set before the tool can run, or null when it is ready. */
  check?: (pipeline: Pipeline) => string | null;
}
