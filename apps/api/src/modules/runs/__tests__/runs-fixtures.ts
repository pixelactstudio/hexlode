import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../../packages/conformance/fixtures");

/** A conformance fixture: `photo.jpg` is a 48 by 32 JPEG, red on the left half and blue on the right. */
export function fixture(name: string) {
  return new Uint8Array(readFileSync(resolve(FIXTURES, name)));
}

interface FixtureNode {
  id: string;
  type: string;
  settings?: Record<string, unknown>;
}

/** A `.hexlode` file whose nodes are connected in a chain, in the order given. */
export function chainPipeline(nodes: FixtureNode[], extraNodes: FixtureNode[] = []) {
  const all = [...nodes, ...extraNodes];
  return JSON.stringify({
    format: "hexlode-pipeline",
    version: 2,
    name: "Server run",
    pipeline: {
      nodes: all.map((node, index) => ({
        id: node.id,
        type: node.type,
        settings: node.settings ?? {},
        position: { x: index * 240, y: 0 },
      })),
      connections: nodes.slice(1).map((node, index) => ({
        id: `link-${index}`,
        source: nodes[index]?.id ?? "",
        sourcePort: "out",
        target: node.id,
      })),
    },
  });
}

/** Files, then Resize to 24 pixels wide, then Convert to WebP, then Output. */
export function pipelineText() {
  return chainPipeline([
    { id: "files", type: "files" },
    { id: "resize", type: "resize", settings: { mode: "width", width: 24 } },
    { id: "convert", type: "convert", settings: { format: "webp" } },
    { id: "output", type: "output" },
  ]);
}

/** Files straight to Output, with a Palette node the native engine does not run beside them. */
export function unsupportedPipelineText() {
  return chainPipeline(
    [
      { id: "files", type: "files" },
      { id: "output", type: "output" },
    ],
    [{ id: "palette", type: "palette" }],
  );
}

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;

/** Reads a zip whose entries are stored uncompressed, through its central directory. */
export function readStoredZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let offset = bytes.byteLength - 22; offset >= 0; offset -= 1) {
    if (view.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw new Error("The zip has no end of central directory record");
  const count = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== CENTRAL_DIRECTORY_ENTRY) throw new Error("Damaged central directory");
    const method = view.getUint16(cursor + 10, true);
    const size = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (method !== 0) throw new Error(`${name} is compressed`);
    if (view.getUint32(localOffset, true) !== LOCAL_FILE_HEADER) throw new Error(`${name} has no local header`);
    const start = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    entries.set(name, bytes.slice(start, start + size));
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function ascii(bytes: Uint8Array, start: number, length: number) {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

/** The format and size a WebP file's header gives, for lossy, lossless and extended files. */
export function webpSize(bytes: Uint8Array) {
  if (ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") throw new Error("Not a WebP file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8X") {
    return { width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) };
  }
  if (chunk === "VP8 ") {
    if (view.getUint8(23) !== 0x9d || view.getUint8(24) !== 0x01 || view.getUint8(25) !== 0x2a) {
      throw new Error("Damaged VP8 frame");
    }
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  throw new Error(`Unexpected WebP chunk ${chunk}`);
}
