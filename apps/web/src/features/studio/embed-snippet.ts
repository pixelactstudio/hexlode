/**
 * The HTML that puts a pipeline on another website with Drop: the `<hexlode-drop>` element, which
 * runs the pipeline on the visitor's device before their form uploads the images. The tag, the
 * attributes and the script address follow `packages/sdk` (its README and `src/constants.ts`).
 */

import type { NamedPipeline } from "@hexlode/format";

/** Why Drop cannot run a pipeline: an analytics code, the menu item's label and a sentence. */
export interface EmbedProblem {
  code: "no_output";
  /** The disabled menu item, with the reason in a few words. */
  label: string;
  message: string;
}

/**
 * Why a pipeline cannot be embedded with Drop, or null when it can. Drop needs an Output node, so
 * the Studio refuses a pipeline without one rather than copying a snippet that fails on the website.
 */
export function embedProblem({ pipeline }: Pick<NamedPipeline, "pipeline">): EmbedProblem | null {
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
 * Where websites load the SDK from, as its README says. The link takes fixes to one minor version
 * and nothing newer, so a release never changes a website by itself. The site deploys before a new
 * version is on npm, so the link moves by hand afterwards: `scripts/check-sdk-links.sh` fails in
 * the nightly run until every link names the published version.
 */
export const SDK_SCRIPT_URL = "https://cdn.jsdelivr.net/npm/@hexlode/sdk@0.3/dist/index.js";

/** Drop's element tag, `TAG_NAME` in `packages/sdk/src/constants.ts`. */
const DROP_TAG_NAME = "hexlode-drop";

/** The form field the processed files are sent under in the snippet. */
const DROP_FIELD_NAME = "images";

/** Text made safe inside a double-quoted HTML attribute. */
function escapeAttribute(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * The snippet to paste into a website's form: the SDK's script and the element with the pipeline,
 * given as the path of its file or as its code.
 */
export function dropEmbedSnippet(pipeline: string) {
  return [
    `<script type="module" src="${SDK_SCRIPT_URL}"></script>`,
    `<${DROP_TAG_NAME} name="${DROP_FIELD_NAME}" multiple pipeline="${escapeAttribute(pipeline)}"></${DROP_TAG_NAME}>`,
  ].join("\n");
}

/** The script that gives the element a pipeline file imported as data. */
export function dropImportSnippet(fileName: string) {
  return [
    `// For <${DROP_TAG_NAME} name="${DROP_FIELD_NAME}" multiple></${DROP_TAG_NAME}> in your page.`,
    'import "@hexlode/sdk";',
    `import pipeline from ${JSON.stringify(`./${fileName}`)};`,
    "",
    `document.querySelector("${DROP_TAG_NAME}").pipeline = pipeline;`,
  ].join("\n");
}
