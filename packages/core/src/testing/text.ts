/**
 * A text renderer for tests in any runtime: each character other than a space is a solid block in
 * the text's colour. It stands in for the host's font engine, which draws real glyphs, so node
 * tests check placement, tiling and blending without depending on the fonts a machine has.
 */
import type { TextOptions, TextRenderer } from "../images/text.ts";
import type { Pixels } from "../images/types.ts";

function renderBlocks(text: string, options: TextOptions): Pixels {
  const size = Math.max(1, Math.round(options.size));
  const advance = Math.max(1, Math.round(size * 0.6));
  const width = Math.max(1, advance * text.length);
  const height = size;
  const data = new Uint8ClampedArray(width * height * 4);
  const [red, green, blue] = options.colour;
  for (const [index, character] of [...text].entries()) {
    if (character.trim() === "") continue;
    for (let y = 0; y < height; y += 1) {
      // A one-pixel gap keeps neighbouring characters apart.
      for (let x = index * advance; x < (index + 1) * advance - 1; x += 1) {
        const at = (y * width + x) * 4;
        data[at] = red;
        data[at + 1] = green;
        data[at + 2] = blue;
        data[at + 3] = 255;
      }
    }
  }
  return { data, width, height };
}

export const blockTextRenderer: TextRenderer = { render: renderBlocks };
