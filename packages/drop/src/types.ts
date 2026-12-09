import type { DROP_ERROR_CODES } from "#/constants";

/** Why the element refused a pipeline or files, or could not process them. */
export type DropErrorCode = (typeof DROP_ERROR_CODES)[number];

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
  /** The file it came from. Absent for files made from several, such as a PDF of every image. */
  source?: { name: string; type: string; size: number };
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
export interface DropErrorDetail {
  code: DropErrorCode;
  message: string;
}
