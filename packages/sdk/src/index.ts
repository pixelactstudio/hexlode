/**
 * `@hexlode/sdk` runs Hexlode pipelines on a visitor's device from other websites. `runPipeline`
 * does it from a site's own code. Importing this module also defines `<hexlode-drop>`, a drop zone
 * that submits the processed files with its form.
 */
import { TAG_NAME } from "#/constants";
import { HexlodeDropElement } from "#/element";
import type { HexlodeErrorDetail, DropProcessedDetail, DropProcessingDetail } from "#/types";

export {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_FILES,
  ERROR_EVENT,
  MAX_FILE_BYTES_LIMIT,
  MAX_FILES_LIMIT,
  MAX_IMAGE_PIXELS,
  PROCESSED_EVENT,
  PROCESSING_EVENT,
  TAG_NAME,
} from "#/constants";
export { HexlodeDropElement } from "#/element";
export { HexlodeError } from "#/errors";
export { checkPipeline } from "#/pipeline-source";
export { runPipeline, type RunPipelineOptions } from "#/run-pipeline";
export type * from "#/types";

if (typeof customElements !== "undefined" && !customElements.get(TAG_NAME)) {
  customElements.define(TAG_NAME, HexlodeDropElement);
}

declare global {
  interface HTMLElementTagNameMap {
    "hexlode-drop": HexlodeDropElement;
  }

  interface HTMLElementEventMap {
    "hexlode-drop:processing": CustomEvent<DropProcessingDetail>;
    "hexlode-drop:processed": CustomEvent<DropProcessedDetail>;
    "hexlode-drop:error": CustomEvent<HexlodeErrorDetail>;
  }
}
