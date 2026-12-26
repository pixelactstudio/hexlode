import { fileItem, stemOf } from "../../file-items/file-item.ts";
import { createPdfWriter, deflate, jpegComponents, jpegIsComplete, type PdfImage } from "../../file-items/pdf.ts";
import type { FailedInput } from "../../engine/types.ts";
import { flatten } from "../../images/compose.ts";
import { asImage, codecsOf, uprightPixelsOf } from "../../images/image-item.ts";
import type { Codecs, ImageItem, Pixels } from "../../images/types.ts";
import { imagesToPdfEntry, type ImagesToPdfSettings } from "@hexlode/format";
import { defineNode } from "../define-node.ts";

const PAPER = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
};
/** Points per pixel when a page takes the image's size: 72 points per inch at 96 pixels. */
const POINTS_PER_PIXEL = 0.75;
const POINTS_PER_MILLIMETRE = 72 / 25.4;

/** The JPEG file itself, when a PDF can show it as it is: upright, grey or RGB. */
function embeddableJpeg(item: ImageItem): PdfImage | undefined {
  const { encoded } = item.payload;
  if (item.meta.format !== "jpeg" || !encoded || (item.meta.orientation ?? 1) !== 1) return undefined;
  const components = jpegComponents(encoded);
  // A cut-off file is decoded instead, so it fails here and not in the reader's PDF viewer.
  if ((components !== 1 && components !== 3) || !jpegIsComplete(encoded)) return undefined;
  return {
    width: item.meta.width ?? 0,
    height: item.meta.height ?? 0,
    colourSpace: components === 1 ? "DeviceGray" : "DeviceRGB",
    filter: "DCTDecode",
    data: encoded,
  };
}

async function encodePixels(pixels: Pixels, settings: ImagesToPdfSettings, codecs: Codecs): Promise<PdfImage> {
  // Pages are white, so transparency becomes white.
  const opaque = flatten(pixels, [255, 255, 255, 255]);
  const image = { width: opaque.width, height: opaque.height, colourSpace: "DeviceRGB" as const };
  if (settings.compression === "jpeg") {
    const data = await codecs.encode(
      {
        format: "jpeg",
        options: { quality: settings.quality, progressive: false, chromaSubsampling: "420" },
      },
      opaque,
    );
    return { ...image, filter: "DCTDecode", data };
  }
  const rgb = new Uint8Array(opaque.width * opaque.height * 3);
  // Both buffers hold width × height pixels, so every read is in bounds.
  for (let index = 0, at = 0; index < rgb.length; index += 3, at += 4) {
    rgb[index] = opaque.data[at] ?? 0;
    rgb[index + 1] = opaque.data[at + 1] ?? 0;
    rgb[index + 2] = opaque.data[at + 2] ?? 0;
  }
  return { ...image, filter: "FlateDecode", data: await deflate(rgb) };
}

/** The page for an image and the box the image fills, centred inside the margins. */
function layout(image: PdfImage, settings: ImagesToPdfSettings) {
  const margin = settings.margin * POINTS_PER_MILLIMETRE;
  if (settings.pageSize === "image") {
    const width = image.width * POINTS_PER_PIXEL;
    const height = image.height * POINTS_PER_PIXEL;
    return {
      width: width + margin * 2,
      height: height + margin * 2,
      box: { x: margin, y: margin, width, height },
    };
  }
  const paper = PAPER[settings.pageSize];
  const landscape =
    settings.orientation === "landscape" || (settings.orientation === "auto" && image.width > image.height);
  const page = landscape ? { width: paper.height, height: paper.width } : paper;
  const room = { width: page.width - margin * 2, height: page.height - margin * 2 };
  const scale = Math.min(room.width / image.width, room.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return {
    ...page,
    box: { x: (page.width - width) / 2, y: (page.height - height) / 2, width, height },
  };
}

export const imagesToPdfNode = defineNode(imagesToPdfEntry, {
  version: 2,
  async run(input, settings, context) {
    if (input.mode !== "all") throw new Error("Images to PDF waits for every item.");
    const codecs = codecsOf(context);
    const writer = createPdfWriter();
    let bytesIn = 0;
    let index = -1;
    let pages = 0;
    const failed: FailedInput[] = [];
    for await (const entry of input.items) {
      index += 1;
      const item = asImage(entry);
      let image = embeddableJpeg(item);
      if (!image) {
        let upright: Pixels;
        try {
          upright = await uprightPixelsOf(item, codecs);
        } catch (reason) {
          failed.push({ failed: index, reason });
          continue;
        }
        image = await encodePixels(upright, settings, codecs);
      }
      pages += 1;
      writer.addPage({ ...layout(image, settings), image });
      bytesIn += item.meta.size ?? 0;
    }
    if (pages === 0) return failed;
    const name = `${stemOf(settings.name.trim() || "images")}.pdf`;
    const pdf = fileItem({ kind: "document", format: "pdf" }, name, writer.finish(), {
      size: bytesIn,
      format: "pdf",
    });
    return [{ port: "out", item: pdf }, ...failed];
  },
});
