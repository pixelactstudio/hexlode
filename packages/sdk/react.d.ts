/**
 * Types `<hexlode-drop>` in React 19 JSX. Import it once, anywhere TypeScript checks:
 * `import type {} from "@hexlode/sdk/react";`. It adds no code and no dependency.
 */
import type { HexlodeDropElement, PipelineFile } from "@hexlode/sdk";
import type { DetailedHTMLProps, HTMLAttributes } from "react";

interface HexlodeDropAttributes {
  pipeline?: string | PipelineFile;
  name?: string;
  accept?: string;
  multiple?: boolean;
  "max-files"?: number | string;
  "max-file-size"?: number | string;
  required?: boolean;
  disabled?: boolean;
  label?: string;
  unstyled?: boolean;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "hexlode-drop": DetailedHTMLProps<HTMLAttributes<HexlodeDropElement>, HexlodeDropElement> &
        HexlodeDropAttributes;
    }
  }
}
