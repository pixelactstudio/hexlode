/**
 * Runs one conformance case through the browser engine and lists what differs from its
 * expectations. It checks what the native runner checks: the run status, the failing items, the
 * required warnings, the delivered (node, path) set, for each image its format, size, metadata
 * facts, sampled upright pixels and how it was encoded, and for each data file or document what its bytes hold.
 */
import {
  createInlineHost,
  createMemoryOutputStore,
  runPipeline,
  type RunEvent,
  type SourceItem,
} from "@hexlode/core/engine";
import { fileKind } from "@hexlode/core/file-items";
import { applyOrientation, imageKind } from "@hexlode/core/images";
import { productRegistry } from "@hexlode/core/nodes";
import { decodeFile, sourceFromBytes } from "@hexlode/core/testing";
import { browserCodecs, offscreenTextRenderer } from "@hexlode/host-browser";

import { fixtureBytes, type LoadedCase } from "#/cases";
import type { ExpectedOutput } from "#/validators";

type DecodedFile = Awaited<ReturnType<typeof decodeFile>>;

function describeError(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}

/** Checks one delivered file against its expectation, adding a line per mismatch. */
function checkOutput(expected: ExpectedOutput, file: DecodedFile, problems: string[]) {
  const fail = (problem: string) => problems.push(`${expected.path}: ${problem}`);
  if (file.format !== expected.format) fail(`format ${file.format} instead of ${expected.format}`);
  if (expected.width === undefined || expected.height === undefined) {
    fail("an image needs an expected width and height");
  } else if (file.width !== expected.width || file.height !== expected.height) {
    fail(`size ${file.width}x${file.height} instead of ${expected.width}x${expected.height}`);
  }
  if (expected.contains.length > 0) fail("only data files can be checked for text");
  const { metadata } = expected;
  const present: [string, boolean | undefined, boolean][] = [
    ["exif", metadata.exif, file.metadata.exif !== undefined],
    ["xmp", metadata.xmp, file.metadata.xmp !== undefined],
    ["icc", metadata.icc, file.metadata.icc !== undefined],
    ["gps", metadata.gps, file.exif.hasGps],
  ];
  for (const [name, wanted, actual] of present) {
    if (wanted !== undefined && wanted !== actual) fail(`${name} is ${actual}`);
  }
  if (metadata.orientation !== undefined && file.exif.orientation !== metadata.orientation) {
    fail(`orientation ${file.exif.orientation} instead of ${metadata.orientation}`);
  }
  if (metadata.copyright !== undefined && file.exif.copyright !== metadata.copyright) {
    fail(`copyright ${JSON.stringify(file.exif.copyright)}`);
  }
  if (metadata.artist !== undefined && file.exif.artist !== metadata.artist) {
    fail(`artist ${JSON.stringify(file.exif.artist)}`);
  }
  const upright = applyOrientation(file.pixels, file.exif.orientation);
  for (const pixel of expected.pixels) {
    if (pixel.x >= upright.width || pixel.y >= upright.height) {
      fail(`pixel ${pixel.x},${pixel.y} is outside the image`);
      continue;
    }
    const offset = (pixel.y * upright.width + pixel.x) * 4;
    const actual = Array.from(upright.data.subarray(offset, offset + 4));
    const off = actual.some((value, index) => Math.abs(value - (pixel.rgba[index] ?? 0)) > pixel.tolerance);
    if (off) {
      fail(
        `pixel ${pixel.x},${pixel.y} is [${actual.join(", ")}], expected [${pixel.rgba.join(", ")}] within ${pixel.tolerance}`,
      );
    }
  }
}

/** A JPEG's luma sampling factors, by the chroma subsampling they mean. */
const CHROMA: Readonly<Record<number, string>> = { 34: "420", 17: "444" };

/** How a PNG or JPEG file says it was written: its interlacing, or its scans and chroma. */
function encodingOf(bytes: Uint8Array): Record<string, unknown> {
  // A PNG's interlace method is the last byte of its IHDR chunk.
  if (bytes[0] === 0x89) return { interlaced: bytes[28] === 1 };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 11 < bytes.length) {
    const marker = view.getUint8(at + 1);
    // A baseline, extended or progressive frame header.
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { progressive: marker === 0xc2, chroma: CHROMA[view.getUint8(at + 11)] };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return {};
}

/** Checks the facts about how a file was written that its expectation lists. */
function checkEncoding(expected: ExpectedOutput, bytes: Uint8Array, problems: string[]) {
  const actual = encodingOf(bytes);
  for (const [name, wanted] of Object.entries(expected.encoding)) {
    if (actual[name] !== wanted) problems.push(`${expected.path}: ${name} is ${String(actual[name])}`);
  }
}

/** Formats checked from their bytes instead of decoded as images. */
const DATA_AND_DOCUMENTS: readonly string[] = ["pdf", "ico", "json", "text"];

/** Whether `actual` holds everything in `expected`: objects by their listed keys, arrays item by item. */
function jsonMatches(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((wanted, index) => jsonMatches(wanted, actual[index]))
    );
  }
  if (expected !== null && typeof expected === "object") {
    if (actual === null || typeof actual !== "object" || Array.isArray(actual)) return false;
    return Object.entries(expected).every(
      ([key, wanted]) => Object.hasOwn(actual, key) && jsonMatches(wanted, (actual as Record<string, unknown>)[key]),
    );
  }
  return expected === actual;
}

/** The page objects of a PDF: dictionaries of `/Type /Page`, not `/Type /Pages`. */
function pdfPages(bytes: Uint8Array): number {
  const needle = new TextEncoder().encode("/Type /Page ");
  let count = 0;
  for (let at = 0; at + needle.length <= bytes.length; at += 1) {
    if (needle.every((byte, offset) => bytes[at + offset] === byte)) count += 1;
  }
  return count;
}

/** An ICO directory stores a side of 256 pixels as 0. */
function icoSide(value: number) {
  return value === 0 ? 256 : value;
}

/** The width and height of each entry in an ICO directory, or `undefined` when it is not one. */
function icoEntries(bytes: Uint8Array): [number, number][] | undefined {
  if (bytes.length < 6) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, true) !== 0 || view.getUint16(2, true) !== 1) return undefined;
  const count = view.getUint16(4, true);
  if (bytes.length < 6 + count * 16) return undefined;
  return Array.from({ length: count }, (_, index): [number, number] => {
    const at = 6 + index * 16;
    return [icoSide(view.getUint8(at)), icoSide(view.getUint8(at + 1))];
  });
}

function isUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** Checks a delivered data or document file against its expectation, from its bytes. */
function checkFile(expected: ExpectedOutput, bytes: Uint8Array, problems: string[]) {
  const fail = (problem: string) => problems.push(`${expected.path}: ${problem}`);
  if (expected.width !== undefined || expected.height !== undefined || expected.pixels.length > 0) {
    fail("width, height and pixels are for images");
  }
  if (expected.contains.length > 0 && expected.format !== "json" && expected.format !== "text") {
    fail("only JSON and text files can be checked for text");
  }
  switch (expected.format) {
    case "pdf": {
      const head = new TextDecoder("latin1").decode(bytes.subarray(0, 5));
      const tail = new TextDecoder("latin1").decode(bytes.subarray(Math.max(0, bytes.length - 64))).trimEnd();
      if (head !== "%PDF-" || !tail.endsWith("%%EOF")) fail("not a PDF file");
      const pages = pdfPages(bytes);
      if (expected.pages !== undefined && expected.pages !== pages) fail(`${pages} pages`);
      return;
    }
    case "ico": {
      const entries = icoEntries(bytes);
      if (entries === undefined) {
        fail("not an ICO file");
      } else if (expected.entries !== undefined && JSON.stringify(entries) !== JSON.stringify(expected.entries)) {
        fail(`entries ${JSON.stringify(entries)}`);
      }
      return;
    }
    default: {
      const text = isUtf8(bytes);
      if (text === undefined) {
        fail("not UTF-8 text");
        return;
      }
      if (expected.format === "json") {
        try {
          const value: unknown = JSON.parse(text);
          if (expected.json !== undefined && !jsonMatches(expected.json, value)) fail(`JSON ${JSON.stringify(value)}`);
        } catch (reason) {
          fail(`not JSON: ${describeError(reason)}`);
        }
      }
      for (const wanted of expected.contains) {
        if (!text.includes(wanted)) fail(`does not contain ${JSON.stringify(wanted)}`);
      }
    }
  }
}

/** The source items of a case, built the way the app builds them from dropped files. */
function sourcesOf(loaded: LoadedCase): Promise<SourceItem[]> {
  return Promise.all(
    loaded.case.inputs.map(async (input, index) =>
      sourceFromBytes(input.name, await fixtureBytes(input.fixture), index),
    ),
  );
}

/** Runs a case, returning what went wrong: one line per problem, none when it passes. */
export async function runCase(loaded: LoadedCase): Promise<string[]> {
  const want = loaded.case.expect;
  const problems: string[] = [];
  const output = createMemoryOutputStore();
  const host = createInlineHost({
    registry: productRegistry,
    output,
    services: { codecs: browserCodecs, text: offscreenTextRenderer },
    kinds: { image: imageKind, data: fileKind, document: fileKind },
  });
  const events: RunEvent[] = [];
  const result = await runPipeline({
    pipeline: loaded.pipeline.pipeline,
    registry: productRegistry,
    sources: await sourcesOf(loaded),
    host,
    onEvent: (event) => events.push(event),
  });

  if (result.status !== want.status) {
    const reason = result.error === undefined ? "" : ` (${result.error})`;
    problems.push(`status ${result.status}${reason} instead of ${want.status}`);
  }

  // The browser engine reports a failing item by node and message; it has no error codes, so
  // failures are compared by node. Every failing item must be expected, and every expected one
  // must fail.
  const failures = events
    .flatMap((event) =>
      event.type === "node-item" && event.status === "failed" ? [`${event.nodeId}: ${event.error ?? ""}`] : [],
    )
    .toSorted();
  const failedNodes = events
    .flatMap((event) => (event.type === "node-item" && event.status === "failed" ? [event.nodeId] : []))
    .toSorted();
  const expectedFailedNodes = want.failures.map((failure) => failure.node).toSorted();
  if (JSON.stringify(failedNodes) !== JSON.stringify(expectedFailedNodes)) {
    const wanted = want.failures.map((failure) => `${failure.node} (${failure.code})`).join(", ");
    problems.push(`failures [${failures.join("; ")}] instead of [${wanted}]`);
  }

  const warnings = events.flatMap((event) => (event.type === "node-warning" ? [event.warning.code] : []));
  for (const code of want.warnings) {
    if (!warnings.includes(code)) problems.push(`no \`${code}\` warning`);
  }

  // Delivered names are resolved at delivery (duplicates numbered), in the order the files were
  // written, so the delivery's names line up with the written bytes.
  const delivered: { node: string; path: string; bytes: Uint8Array }[] = [];
  for (const delivery of result.deliveries) {
    const written = output.files(delivery.nodeId);
    for (const [index, file] of delivery.files.entries()) {
      const bytes = written[index]?.bytes;
      if (bytes === undefined) {
        problems.push(`${delivery.nodeId} delivered ${file.name} without its bytes`);
        continue;
      }
      delivered.push({ node: delivery.nodeId, path: file.name, bytes });
    }
  }
  const deliveredPaths = delivered.map(({ node, path }) => `${node} ${path}`).toSorted();
  const expectedPaths = want.outputs.map(({ node, path }) => `${node} ${path}`).toSorted();
  if (JSON.stringify(deliveredPaths) !== JSON.stringify(expectedPaths)) {
    problems.push(`delivered [${deliveredPaths.join(", ")}] instead of [${expectedPaths.join(", ")}]`);
  }

  for (const expected of want.outputs) {
    const found = delivered.find(({ node, path }) => node === expected.node && path === expected.path);
    if (!found) continue;
    if (expected.maxBytes !== undefined && found.bytes.length > expected.maxBytes) {
      problems.push(`${expected.path}: ${found.bytes.length} bytes, more than ${expected.maxBytes}`);
    }
    if (DATA_AND_DOCUMENTS.includes(expected.format)) {
      checkFile(expected, found.bytes, problems);
      continue;
    }
    let file: DecodedFile;
    try {
      file = await decodeFile(found.bytes);
    } catch (reason) {
      problems.push(`${expected.path}: does not decode: ${describeError(reason)}`);
      continue;
    }
    checkOutput(expected, file, problems);
    checkEncoding(expected, found.bytes, problems);
  }
  return problems;
}
