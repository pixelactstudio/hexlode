/**
 * Runs one conformance case through the browser engine and lists what differs from its
 * expectations. It checks what the native runner checks: the run status, the failing items, the
 * required warnings, the delivered (node, path) set, for each image its format, size, metadata
 * facts and sampled upright pixels, and for each data file its text.
 */
import { jsquashCodecs } from "@hexlode/core/codecs";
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
import { DATA_FORMATS } from "@hexlode/format";
import { offscreenTextRenderer } from "@hexlode/host-browser";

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

function isDataFormat(format: string): boolean {
  return (DATA_FORMATS as readonly string[]).includes(format);
}

/** Checks a delivered data file (JSON or text): its text and, for JSON, that it parses. */
function checkDataOutput(expected: ExpectedOutput, bytes: Uint8Array, problems: string[]) {
  const fail = (problem: string) => problems.push(`${expected.path}: ${problem}`);
  if (expected.width !== undefined || expected.height !== undefined || expected.pixels.length > 0) {
    fail("data files have no size or pixels to check");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("is not UTF-8 text");
    return;
  }
  if (expected.format === "json") {
    try {
      JSON.parse(text);
    } catch {
      fail("is not valid JSON");
    }
  }
  for (const wanted of expected.contains) {
    if (!text.includes(wanted)) fail(`does not contain ${JSON.stringify(wanted)}`);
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
    services: { codecs: jsquashCodecs, text: offscreenTextRenderer },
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
    .sort();
  const failedNodes = events
    .flatMap((event) => (event.type === "node-item" && event.status === "failed" ? [event.nodeId] : []))
    .sort();
  const expectedFailedNodes = want.failures.map((failure) => failure.node).sort();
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
  const deliveredPaths = delivered.map(({ node, path }) => `${node} ${path}`).sort();
  const expectedPaths = want.outputs.map(({ node, path }) => `${node} ${path}`).sort();
  if (JSON.stringify(deliveredPaths) !== JSON.stringify(expectedPaths)) {
    problems.push(`delivered [${deliveredPaths.join(", ")}] instead of [${expectedPaths.join(", ")}]`);
  }

  for (const expected of want.outputs) {
    const found = delivered.find(({ node, path }) => node === expected.node && path === expected.path);
    if (!found) continue;
    if (isDataFormat(expected.format)) {
      checkDataOutput(expected, found.bytes, problems);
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
  }
  return problems;
}
