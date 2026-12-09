/**
 * The HTML that puts a pipeline on another website with Drop: the `<hexlode-drop>` element, which
 * runs the pipeline on the visitor's device before their form uploads the images. The tag, the
 * attributes and the script address follow `packages/drop` (its README and `src/constants.ts`).
 */

import { isCustomNodeType, type NamedPipeline } from "@hexlode/format";

/** Why Drop cannot run a pipeline: an analytics code, the menu item's label and a sentence. */
export interface EmbedProblem {
  code: "custom_nodes" | "no_output";
  /** The disabled menu item, with the reason in a few words. */
  label: string;
  message: string;
}

/**
 * Why a pipeline cannot be embedded with Drop, or null when it can. Drop runs built-in nodes only
 * and needs an Output node, so the Studio refuses such a pipeline rather than copying a snippet
 * that fails on the website.
 */
export function embedProblem({ pipeline }: Pick<NamedPipeline, "pipeline">): EmbedProblem | null {
  if (pipeline.nodes.some((node) => isCustomNodeType(node.type))) {
    return {
      code: "custom_nodes",
      label: "Embed on a website (not with custom nodes)",
      message: "Drop runs built-in nodes only, so a pipeline with custom nodes cannot be embedded yet.",
    };
  }
  if (!pipeline.nodes.some((node) => node.type === "output")) {
    return {
      code: "no_output",
      label: "Embed on a website (needs an Output node)",
      message: "Add an Output node: Drop sends what reaches it with the form.",
    };
  }
  return null;
}

/**
 * The pipeline as the snippet carries it, for a pipeline `embedProblem` accepts. Drop refuses any
 * file that lists custom node modules, so modules listed for nodes no longer there are left out.
 */
export function embeddablePipeline(named: NamedPipeline): NamedPipeline {
  if (!named.requires) return named;
  const { requires: _unused, ...rest } = named;
  return rest;
}

/** Where websites load Drop from, as its README says. */
export const DROP_SCRIPT_URL = "https://cdn.jsdelivr.net/npm/@hexlode/drop/dist/index.js";

/** Drop's element tag, `TAG_NAME` in `packages/drop/src/constants.ts`. */
const DROP_TAG_NAME = "hexlode-drop";

/** The form field the processed files are sent under in the snippet. */
const DROP_FIELD_NAME = "images";

/** Text made safe inside a double-quoted HTML attribute. */
function escapeAttribute(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** The snippet to paste into a website's form: Drop's script and the element with the pipeline. */
export function dropEmbedSnippet(pipelineLink: string) {
  return [
    `<script type="module" src="${DROP_SCRIPT_URL}"></script>`,
    `<${DROP_TAG_NAME} name="${DROP_FIELD_NAME}" multiple pipeline="${escapeAttribute(pipelineLink)}"></${DROP_TAG_NAME}>`,
  ].join("\n");
}
