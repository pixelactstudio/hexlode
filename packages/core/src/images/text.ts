/**
 * Text drawn into images, by Text watermark and Contact sheet. Drawing glyphs needs a font engine,
 * such as a canvas in a browser, so the host injects a renderer through the engine services.
 * Placing and blending the glyphs uses our own compositing, like every other node.
 */
import type { NodeContext } from "#/engine/types";
import type { Rgba } from "#/images/colour";
import type { Pixels } from "#/images/types";

export type FontFamily = "sans-serif" | "serif" | "monospace";

export interface TextOptions {
  /** Font size in pixels. */
  size: number;
  colour: Rgba;
  family: FontFamily;
  bold: boolean;
  /** Clockwise rotation in degrees. */
  angle?: number;
}

export interface TextRenderer {
  /** The text in its colour on a transparent background, cropped close to the glyphs. */
  render: (text: string, options: TextOptions) => Pixels;
}

/** The host's text renderer, from `services.text`. */
export function textOf(context: NodeContext): TextRenderer {
  const text = context.services.text as TextRenderer | undefined;
  if (!text) throw new Error("Drawing text is not available here.");
  return text;
}
