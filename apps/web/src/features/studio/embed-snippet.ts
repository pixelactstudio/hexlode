/**
 * The HTML that puts a pipeline on another website with Drop: the `<hexlode-drop>` element, which
 * runs the pipeline on the visitor's device before their form uploads the images. The tag, the
 * attributes and the script address follow `packages/drop` (its README and `src/constants.ts`).
 */

/** Where websites load Drop from, as its README says. */
export const DROP_SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/@hexlode/drop/dist/index.js'

/** Drop's element tag, `TAG_NAME` in `packages/drop/src/constants.ts`. */
const DROP_TAG_NAME = 'hexlode-drop'

/** The form field the processed files are sent under in the snippet. */
const DROP_FIELD_NAME = 'images'

/** Text made safe inside a double-quoted HTML attribute. */
function escapeAttribute(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

/** The snippet to paste into a website's form: Drop's script and the element with the pipeline. */
export function dropEmbedSnippet(pipelineLink: string) {
  return [
    `<script type="module" src="${DROP_SCRIPT_URL}"></script>`,
    `<${DROP_TAG_NAME} name="${DROP_FIELD_NAME}" multiple pipeline="${escapeAttribute(pipelineLink)}"></${DROP_TAG_NAME}>`,
  ].join('\n')
}
