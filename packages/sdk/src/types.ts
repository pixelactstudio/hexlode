import type { ERROR_CODES } from "#/constants";

/** Why a pipeline or files were refused, or could not be processed. */
export type HexlodeErrorCode = (typeof ERROR_CODES)[number];

/**
 * A `.hexlode` file as data, such as `import web from "./web.hexlode.json"` gives. It is checked
 * when the pipeline is read, exactly as a file is, so this type only tells pipelines from other
 * things.
 */
export interface PipelineFile {
  format: string;
  version: number;
  name: string;
  pipeline: {
    nodes: readonly { id: string; type: string; settings: object; position: { x: number; y: number } }[];
    connections: readonly { id: string; source: string; sourcePort: string; target: string }[];
  };
  tool?: {
    title: string;
    description?: string;
    pinned: readonly { node: string; setting: string; label?: string }[];
  };
}

/** One file the pipeline wrote, as `hexlode-drop:processed` describes it. */
export interface DropFileSummary {
  name: string;
  /** Media type, such as `image/webp`. */
  type: string;
  /** Bytes. */
  size: number;
  /** Pixels, for images. */
  width?: number;
  height?: number;
  /** The file it came from, as the visitor gave it. Absent for files made from several, such as a PDF of every image. */
  source?: { name: string; type: string; size: number; file: File };
}

/** `hexlode-drop:processing`: files were taken and are being processed. */
export interface DropProcessingDetail {
  /** How many files are being processed. */
  count: number;
}

/** `hexlode-drop:processed`: the files the pipeline wrote, which are now the element's value. */
export interface DropProcessedDetail {
  files: File[];
  summary: DropFileSummary[];
}

/** `hexlode-drop:error`. The message is for people; the code is for code. Never carries file contents. */
export interface HexlodeErrorDetail {
  code: HexlodeErrorCode;
  message: string;
}
