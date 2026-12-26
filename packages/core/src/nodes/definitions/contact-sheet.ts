import { contactSheetEntry, type ContactSheetSettings } from "@hexlode/format";
import type { FailedInput } from "../../engine/types.ts";
import { stemOf } from "../../file-items/file-item.ts";
import { lumaOf, type Rgba, rgbaOf } from "../../images/colour.ts";
import { canvas, drawOver } from "../../images/compose.ts";
import { asImage, codecsOf, DEFAULT_ENCODE, encodeImage, uprightPixelsOf } from "../../images/image-item.ts";
import { crop } from "../../images/pixel-ops.ts";
import { textOf, type TextRenderer } from "../../images/text.ts";
import type { Codecs, ImageItem, Pixels } from "../../images/types.ts";
import { MAX_SHEET_EDGE, MAX_SHEET_PIXELS } from "../constants.ts";
import { defineNode } from "../define-node.ts";

function layout(settings: ContactSheetSettings) {
  const fontSize = Math.max(9, Math.round(settings.cell * 0.08));
  const labelHeight = settings.labels ? Math.round(fontSize * 1.5) : 0;
  const width = settings.columns * (settings.cell + settings.gap) + settings.gap;
  const rowHeight = settings.cell + labelHeight + settings.gap;
  const fitting = Math.max(
    1,
    Math.min(
      Math.floor((MAX_SHEET_EDGE - settings.gap) / rowHeight),
      Math.floor(MAX_SHEET_PIXELS / (width * rowHeight)),
    ),
  );
  const rows = settings.rows > 0 ? Math.min(settings.rows, fitting) : fitting;
  return { fontSize, labelHeight, width, rowHeight, perSheet: rows * settings.columns };
}

/** The image scaled to fit inside, or to fill, a square cell. */
async function fitCell(pixels: Pixels, cell: number, fit: "contain" | "cover", codecs: Codecs) {
  const scale =
    fit === "contain"
      ? Math.min(cell / pixels.width, cell / pixels.height)
      : Math.max(cell / pixels.width, cell / pixels.height);
  const width = Math.max(1, Math.round(pixels.width * scale));
  const height = Math.max(1, Math.round(pixels.height * scale));
  const scaled =
    width === pixels.width && height === pixels.height
      ? pixels
      : await codecs.resize(pixels, width, height, "lanczos3");
  if (fit === "contain") return scaled;
  const side = Math.min(cell, width, height);
  return crop(scaled, Math.floor((width - side) / 2), Math.floor((height - side) / 2), side, side);
}

/** The file name, shortened with an ellipsis until it fits the cell. */
function label(name: string, cell: number, fontSize: number, colour: Rgba, renderer: TextRenderer) {
  const text = name.slice(name.lastIndexOf("/") + 1);
  const options = { size: fontSize, colour, family: "sans-serif" as const, bold: false };
  let rendered = renderer.render(text, options);
  for (let keep = text.length - 1; rendered.width > cell && keep > 0; keep -= 1) {
    rendered = renderer.render(`${text.slice(0, keep)}…`, options);
  }
  return rendered;
}

export const contactSheetNode = defineNode(contactSheetEntry, {
  version: 2,
  async run(input, settings, context) {
    if (input.mode !== "all") throw new Error("Contact sheet waits for every item.");
    const codecs = codecsOf(context);
    const plan = layout(settings);
    const background = rgbaOf(settings.background);
    const ink: Rgba =
      lumaOf(background[0], background[1], background[2]) < 128 ? [255, 255, 255, 255] : [51, 51, 51, 255];
    const sheets = Math.max(1, Math.ceil(input.count / plan.perSheet));
    const base = stemOf(settings.name.trim() || "contact-sheet");
    const outputs: { port: string; item: ImageItem }[] = [];
    let sheet: Pixels | undefined;
    let placed = 0;
    let bytesIn = 0;
    let index = -1;
    const failed: FailedInput[] = [];

    const finish = async () => {
      if (!sheet) return;
      // Images that failed leave no empty rows at the end of the last sheet.
      const rows = Math.ceil((((placed - 1) % plan.perSheet) + 1) / settings.columns);
      const height = rows * plan.rowHeight + settings.gap;
      if (height < sheet.height) sheet = crop(sheet, 0, 0, sheet.width, height);
      const number = outputs.length + 1;
      const name = `${base}${sheets > 1 ? `-${number}` : ""}.${settings.format}`;
      const item: ImageItem = {
        meta: {
          kind: "image",
          format: settings.format,
          name,
          width: sheet.width,
          height: sheet.height,
          source: { size: bytesIn, format: settings.format },
        },
        payload: { pixels: sheet, metadata: {}, metadataChanged: false },
      };
      outputs.push({
        port: "out",
        item: await encodeImage(item, DEFAULT_ENCODE[settings.format], codecs),
      });
      sheet = undefined;
    };

    for await (const entry of input.items) {
      index += 1;
      const item = asImage(entry);
      let upright: Pixels;
      try {
        upright = await uprightPixelsOf(item, codecs);
      } catch (reason) {
        failed.push({ failed: index, reason });
        continue;
      }
      const slot = placed % plan.perSheet;
      if (slot === 0) {
        await finish();
        const left = input.count - placed - failed.length;
        const rows = Math.ceil(Math.min(left, plan.perSheet) / settings.columns);
        sheet = canvas(plan.width, rows * plan.rowHeight + settings.gap, background);
      }
      const x = settings.gap + (slot % settings.columns) * (settings.cell + settings.gap);
      const y = settings.gap + Math.floor(slot / settings.columns) * plan.rowHeight;
      const pixels = await fitCell(upright, settings.cell, settings.fit, codecs);
      const target = sheet as Pixels;
      drawOver(
        target,
        pixels,
        x + Math.floor((settings.cell - pixels.width) / 2),
        y + Math.floor((settings.cell - pixels.height) / 2),
      );
      if (settings.labels) {
        const text = label(item.meta.name, settings.cell, plan.fontSize, ink, textOf(context));
        drawOver(
          target,
          text,
          x + Math.floor((settings.cell - text.width) / 2),
          y + settings.cell + Math.floor((plan.labelHeight - text.height) / 2),
        );
      }
      bytesIn += item.meta.size ?? 0;
      placed += 1;
    }
    await finish();
    return [...outputs, ...failed];
  },
});
