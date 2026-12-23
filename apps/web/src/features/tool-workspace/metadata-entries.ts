/** What an image file says about itself, and what Strip metadata leaves of it. */
import { type ImageMetadata, parseExif, readExifBlock, stripMetadata, type StripOptions } from "@hexlode/core/images";

const SOFTWARE_TAG = 0x0131;
/** Tags of the Exif block that are not camera settings: the version and the date taken. */
const NOT_CAMERA_SETTINGS = new Set([0x9000, 0x9003]);

export interface MetadataEntry {
  id: string;
  label: string;
  value: string;
  kept: boolean;
}

function asciiOf(value: Uint8Array | undefined) {
  if (!value) return null;
  const end = value.indexOf(0);
  return new TextDecoder("latin1").decode(end === -1 ? value : value.subarray(0, end)).trim() || null;
}

/** The text of an XMP property, written as an attribute or as an element. */
function xmpText(xmp: string | undefined, name: string) {
  if (!xmp) return null;
  const attribute = new RegExp(`\\s${name}="([^"]*)"`).exec(xmp)?.[1];
  const element = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(xmp)?.[1];
  return (attribute ?? element?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "))?.trim() || null;
}

const XMP_LOCATION = /\b(?:exif:GPS|photoshop:(?:City|State|Country)|Iptc4xmpCore:(?:Location|CountryCode))/;
/** Any property but the copyright and location ones, which have entries of their own. */
const XMP_OTHER =
  /\b(?:dc|xmp|xmpMM|photoshop|lr|crs|aux|tiff|exif|Iptc4xmpCore|Iptc4xmpExt):(?!rights\b|GPS|City\b|State\b|Country|Location)\w/;

/** "2026:01:02 03:04:05" as "2026-01-02 03:04". */
function dateText(value: string | null) {
  const match = value ? /^(\d{4}):(\d{2}):(\d{2}) (\d{2}:\d{2})/.exec(value) : null;
  return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}` : value;
}

const degrees = (value: number, positive: string, negative: string) =>
  `${Math.abs(value).toFixed(4)}° ${value < 0 ? negative : positive}`;

/** The name inside an ICC profile, such as "Display P3", from its description tag. */
function profileName(icc: Uint8Array) {
  const data = new DataView(icc.buffer, icc.byteOffset, icc.byteLength);
  if (icc.length < 132) return null;
  const count = Math.min(data.getUint32(128), 100);
  for (let index = 0; index < count; index += 1) {
    const at = 132 + index * 12;
    if (at + 12 > icc.length) return null;
    if (data.getUint32(at) !== 0x64657363) continue;
    const start = data.getUint32(at + 4);
    const tag = icc.subarray(start, start + data.getUint32(at + 8));
    // Version 2 profiles hold ASCII text, version 4 ones UTF-16.
    if (asciiOf(tag.subarray(0, 4)) === "desc") return asciiOf(tag.subarray(12));
    if (tag.length < 28) return null;
    const view = new DataView(tag.buffer, tag.byteOffset, tag.byteLength);
    const from = view.getUint32(24);
    return new TextDecoder("utf-16be").decode(tag.subarray(from, from + view.getUint32(20))).trim() || null;
  }
  return null;
}

function describe(metadata: ImageMetadata) {
  const { exif, xmp, icc } = metadata;
  const summary = parseExif(exif);
  const block = exif ? readExifBlock(exif) : null;
  const software = block?.ifd0.find((entry) => entry.tag === SOFTWARE_TAG)?.value;
  const cameraSettings = block?.exif.filter((entry) => !NOT_CAMERA_SETTINGS.has(entry.tag)).length ?? 0;
  // Many cameras repeat their make in the model.
  const { make, model } = summary;
  const camera = make && model && !model.startsWith(make) ? `${make} ${model}` : (model ?? make);
  const { location } = summary;
  const hasLocation = summary.hasGps || (xmp !== undefined && XMP_LOCATION.test(xmp));
  const place = location
    ? `${degrees(location.latitude, "N", "S")}, ${degrees(location.longitude, "E", "W")}`
    : hasLocation
      ? "Where the photo was taken"
      : null;
  const entries: [id: string, label: string, value: string | null][] = [
    ["location", "Location", place],
    ["camera", "Camera", camera],
    ["taken", "Date taken", dateText(summary.dateTaken)],
    ["settings", "Camera settings", cameraSettings > 0 ? `${cameraSettings} values, such as exposure and lens` : null],
    ["author", "Author", summary.artist],
    ["copyright", "Copyright", summary.copyright ?? xmpText(xmp, "dc:rights")],
    ["software", "Software", asciiOf(software) ?? xmpText(xmp, "xmp:CreatorTool")],
    ["xmp", "Descriptions and edits", xmp && XMP_OTHER.test(xmp) ? "Titles, keywords or editing history" : null],
    ["profile", "Colour profile", icc ? (profileName(icc) ?? "Embedded") : null],
  ];
  return entries.flatMap(([id, label, value]) => (value ? [{ id, label, value }] : []));
}

/** What the file holds, each marked with whether it is still there after Strip metadata. */
export function metadataEntries(metadata: ImageMetadata, options: StripOptions): MetadataEntry[] {
  const left = new Set(describe(stripMetadata(metadata, options)).map((entry) => entry.id));
  return describe(metadata).map((entry) => ({ ...entry, kept: left.has(entry.id) }));
}
