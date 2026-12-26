/**
 * jSquash codecs. Each codec's WebAssembly downloads the first time a format is used.
 */
import type { MozJPEGModule } from "@jsquash/jpeg/codec/dec/mozjpeg_dec.js";
import type { ImageFormat } from "../engine/types.ts";
import { jpegIsComplete } from "../file-items/pdf.ts";
import { CodecLoadError, loading } from "./codec-load.ts";
import { canvas, drawOver } from "./compose.ts";
import { assertEncodable } from "./encode-limits.ts";
import { concatBytes } from "./metadata/bytes.ts";
import { firstWebpFrame } from "./metadata/webp.ts";
import type { Codecs, EncodeOptions, Pixels, PngOptions, ResizeMethod } from "./types.ts";

function toImageData(pixels: Pixels): ImageData {
  if (typeof ImageData !== "undefined" && pixels instanceof ImageData) return pixels;
  if (typeof ImageData !== "undefined") {
    return new ImageData(pixels.data as Uint8ClampedArray<ArrayBuffer>, pixels.width, pixels.height);
  }
  return pixels as ImageData;
}

function fromImageData(image: ImageData): Pixels {
  return { data: image.data, width: image.width, height: image.height };
}

const bytes = (buffer: ArrayBuffer) => new Uint8Array(buffer);
const buffer = (data: Uint8Array) =>
  data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
    ? (data.buffer as ArrayBuffer)
    : (data.slice().buffer as ArrayBuffer);

export class DecodeError extends Error {
  constructor(message = "This image could not be decoded. The file may be damaged or incomplete.") {
    super(message);
    this.name = "DecodeError";
  }
}

async function decode(format: ImageFormat, data: Uint8Array): Promise<Pixels> {
  try {
    return await loading(decodeWith(format, data));
  } catch (reason) {
    throw reason instanceof DecodeError || reason instanceof CodecLoadError ? reason : new DecodeError();
  }
}

/** libjpeg's warning for image data that stops early. It fills the rest with grey and carries on. */
const CUT_OFF_WARNING = "premature end of data segment";

let jpegDecoder: Promise<{ module: MozJPEGModule; warnings: string[] }> | undefined;

/** mozjpeg with its warnings collected, since jSquash's own decoder only prints them. */
function jpegModule() {
  jpegDecoder ??= (async () => {
    const [{ default: factory }, { initEmscriptenModule }] = await Promise.all([
      import("@jsquash/jpeg/codec/dec/mozjpeg_dec.js"),
      import("@jsquash/jpeg/utils.js"),
    ]);
    const warnings: string[] = [];
    const overrides = { printErr: (line: string) => warnings.push(line) };
    return { module: await initEmscriptenModule(factory, undefined, overrides as object), warnings };
  })();
  // A codec that failed to download is fetched again for the next image.
  jpegDecoder.catch(() => {
    jpegDecoder = undefined;
  });
  return jpegDecoder;
}

async function decodeJpeg(data: Uint8Array) {
  // Nothing has run yet, so whatever fails here is the codec failing to load.
  const { module, warnings } = await jpegModule().catch((reason: unknown) => {
    throw new CodecLoadError(reason);
  });
  const complete = jpegIsComplete(data);
  // With an end marker added, libjpeg reports that the data ran out only when pixels are missing,
  // so a file that lacks just the marker still opens.
  const input = complete ? data : concatBytes([data, Uint8Array.of(0xff, 0xd9)]);
  warnings.length = 0;
  // `preserveOrientation: false` returns the stored pixels. Rotate / Flip applies the tag. The
  // call is synchronous, so the warnings are this file's.
  const image = module.decode(buffer(input), false);
  if (!complete && warnings.some((line) => line.includes(CUT_OFF_WARNING))) {
    throw new DecodeError("This image is cut off: part of it is missing.");
  }
  return image;
}

async function decodeWith(format: ImageFormat, data: Uint8Array): Promise<Pixels> {
  if (format === "heic") return (await import("./heic.ts")).decodeHeic(data);
  const input = buffer(data);
  let image: ImageData | null;
  switch (format) {
    case "jpeg":
      image = await decodeJpeg(data);
      break;
    case "png":
      image = await (await import("@jsquash/png/decode")).default(input);
      break;
    case "webp": {
      const frame = firstWebpFrame(data);
      image = await (await import("@jsquash/webp/decode")).default(frame ? buffer(frame.still) : input);
      // An animation gives its first frame on the full canvas, as the native engine does.
      if (frame && image) {
        return drawOver(canvas(frame.width, frame.height), fromImageData(image), frame.x, frame.y);
      }
      break;
    }
    case "avif":
      image = await (await import("@jsquash/avif/decode")).default(input);
      break;
    case "jxl":
      image = await (await import("@jsquash/jxl/decode")).default(input);
      break;
    case "qoi":
      image = await (await import("@jsquash/qoi/decode")).default(input);
      break;
  }
  if (!image) throw new Error("The image could not be decoded.");
  return fromImageData(image);
}

async function encodeWith(settings: EncodeOptions, pixels: Pixels): Promise<Uint8Array> {
  assertEncodable(settings.format, pixels.width * pixels.height);
  const image = toImageData(pixels);
  switch (settings.format) {
    case "jpeg": {
      const { quality, progressive, chromaSubsampling } = settings.options;
      const encoder = (await import("@jsquash/jpeg/encode")).default;
      return bytes(
        await encoder(image, {
          quality,
          progressive,
          optimize_coding: true,
          auto_subsample: false,
          chroma_subsample: chromaSubsampling === "444" ? 1 : 2,
        }),
      );
    }
    case "webp": {
      const { quality, lossless, effort, nearLossless, sharpYuv } = settings.options;
      const encoder = (await import("@jsquash/webp/encode")).default;
      return bytes(
        await encoder(image, {
          quality,
          lossless: lossless ? 1 : 0,
          method: effort,
          near_lossless: nearLossless,
          use_sharp_yuv: sharpYuv ? 1 : 0,
          exact: lossless ? 1 : 0,
        }),
      );
    }
    case "avif": {
      const { quality, lossless, effort, chromaSubsampling, sharpYuv } = settings.options;
      const encoder = (await import("@jsquash/avif/encode")).default;
      return bytes(
        await encoder(image, {
          quality: lossless ? 100 : quality,
          lossless,
          speed: 10 - effort,
          subsample: lossless || chromaSubsampling === "444" ? 3 : 1,
          enableSharpYUV: sharpYuv,
        }),
      );
    }
    case "jxl": {
      const { quality, lossless, effort, progressive } = settings.options;
      const encoder = (await import("@jsquash/jxl/encode")).default;
      return bytes(await encoder(image, { quality: lossless ? 100 : quality, lossless, effort, progressive }));
    }
    case "png": {
      const { optimisationLevel, interlace } = settings.options;
      const optimise = (await import("@jsquash/oxipng/optimise")).default;
      return bytes(await optimise(image, { level: optimisationLevel, interlace }));
    }
    case "qoi": {
      const encoder = (await import("@jsquash/qoi/encode")).default;
      return bytes(await encoder(image));
    }
  }
}

async function resizeWith(pixels: Pixels, width: number, height: number, method: ResizeMethod): Promise<Pixels> {
  const resize = (await import("@jsquash/resize")).default;
  return fromImageData(await resize(toImageData(pixels), { width, height, method, fitMethod: "stretch" }));
}

async function optimiseWith(data: Uint8Array, options: PngOptions): Promise<Uint8Array> {
  const optimise = (await import("@jsquash/oxipng/optimise")).default;
  return bytes(
    await optimise(buffer(data), {
      level: options.optimisationLevel,
      interlace: options.interlace,
    }),
  );
}

export const jsquashCodecs: Codecs = {
  decode,
  encode: (settings, pixels) => loading(encodeWith(settings, pixels)),
  resize: (pixels, width, height, method) => loading(resizeWith(pixels, width, height, method)),
  optimisePng: (data, options) => loading(optimiseWith(data, options)),
};
