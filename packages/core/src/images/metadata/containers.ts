import type { ImageFormat } from "../../engine/types.ts";
import { withUprightOrientation } from "./exif.ts";
import { cutHeifAttachments, readHeifMetadata, writeHeifMetadata } from "./heif.ts";
import { cutJpegAttachments, readJpegMetadata, writeJpegMetadata } from "./jpeg.ts";
import { readJxlMetadata, writeJxlMetadata } from "./jxl.ts";
import { readPngMetadata, writePngMetadata } from "./png.ts";
import type { ImageMetadata, MetadataPart } from "./types.ts";
import { readWebpMetadata, writeWebpMetadata } from "./webp.ts";

export async function readMetadata(format: ImageFormat, bytes: Uint8Array): Promise<ImageMetadata> {
  switch (format) {
    case "jpeg":
      return readJpegMetadata(bytes);
    case "png":
      return readPngMetadata(bytes);
    case "webp":
      return readWebpMetadata(bytes);
    case "jxl":
      return readJxlMetadata(bytes);
    case "avif":
      return readHeifMetadata(bytes);
    case "heic": {
      // HEIC rotation lives in `irot` and `imir`, which decoding applies. Phones also write the
      // EXIF tag, which must not turn the pixels a second time.
      const metadata = readHeifMetadata(bytes);
      return metadata.exif ? { ...metadata, exif: withUprightOrientation(metadata.exif) } : metadata;
    }
    case "qoi":
      return {};
  }
}

export interface WrittenMetadata {
  bytes: Uint8Array;
  /** Parts the format could not keep. The run reports a warning for each. */
  dropped: MetadataPart[];
}

/**
 * The file without what is attached to its picture, such as the video of a motion photo, which has
 * metadata of its own. PNG, WebP and JPEG XL need nothing here: writing their metadata copies only
 * the picture.
 */
export function cutAttachments(format: ImageFormat, bytes: Uint8Array) {
  switch (format) {
    case "jpeg":
      return cutJpegAttachments(bytes);
    case "avif":
    case "heic":
      return cutHeifAttachments(bytes);
    case "png":
    case "webp":
    case "jxl":
    case "qoi":
      return bytes;
  }
}

/** Returns the file with its metadata replaced by `metadata`, without re-encoding the image. */
export async function writeMetadata(
  format: ImageFormat,
  bytes: Uint8Array,
  metadata: ImageMetadata,
): Promise<WrittenMetadata> {
  switch (format) {
    case "jpeg":
      return writeJpegMetadata(bytes, metadata);
    case "png":
      return writePngMetadata(bytes, metadata);
    case "webp":
      return writeWebpMetadata(bytes, metadata);
    case "jxl":
      return writeJxlMetadata(bytes, metadata);
    case "avif":
      return writeHeifMetadata(bytes, metadata, "AVIF");
    case "heic":
      return writeHeifMetadata(bytes, metadata, "HEIC");
    case "qoi": {
      const dropped = (["exif", "xmp", "icc"] as const).filter((part) => metadata[part]);
      return { bytes, dropped };
    }
  }
}
