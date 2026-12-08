/**
 * `@hexlode/drop`: importing this module defines `<hexlode-drop>`, a drop zone that runs a Hexlode
 * pipeline on the visitor's device and submits the processed files with its form.
 */
import { TAG_NAME } from "#/constants";
import { HexlodeDropElement } from "#/element";
import type { DropErrorDetail, DropProcessedDetail, DropProcessingDetail } from "#/types";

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
export { DropError } from "#/errors";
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
    "hexlode-drop:error": CustomEvent<DropErrorDetail>;
  }
}
