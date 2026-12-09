import { typesOf } from "../item-types.ts";
import type { ItemType, Port } from "../types.ts";

/** Formats whose encoders take a quality setting. */
export const LOSSY_FORMATS = ["jpeg", "webp", "avif", "jxl"] as const;
export const LOSSY_IMAGE_TYPES = typesOf("image", LOSSY_FORMATS);
export const PNG_TYPES = new Set<ItemType>(["image:png"]);
export const JSON_TYPES = new Set<ItemType>(["data:json"]);
export const TEXT_TYPES = new Set<ItemType>(["data:text"]);
export const ICO_TYPES = new Set<ItemType>(["document:ico"]);
export const PDF_TYPES = new Set<ItemType>(["document:pdf"]);

export const OUTPUT_PORT: Port[] = [{ id: "out", label: "Output" }];

export const DEFAULT_LONGEST_EDGE = 1920;
export const MAX_RESIZE_DIMENSION = 16_383;
export const DEFAULT_TARGET_KILOBYTES = 200;

/** Logos are kept in the pipeline itself, so they must stay small. */
export const MAX_LOGO_BYTES = 512 * 1024;
