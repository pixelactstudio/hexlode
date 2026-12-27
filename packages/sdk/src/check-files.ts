/**
 * Finds the pipeline files of a project and checks them, for the `hexlode-sdk` command and the Vite
 * plugin. Runs in Node.js. A pipeline file is known by what it holds, since any `.json` may be one.
 */
import { open, readdir, stat } from "node:fs/promises";
import { extname, join } from "node:path";

import { checkPipelineFile, PIPELINE_FILE_FORMAT } from "@hexlode/format";

import { MAX_PIPELINE_BYTES } from "#/constants";
import type { PipelineCheck, PipelineProblem } from "#/types";
import { describeBytes } from "#/validators";

export interface CheckedFile extends PipelineCheck {
  file: string;
}

/** Folders that hold installed packages and build output, besides hidden ones. */
const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "out", "coverage"]);
/** Files read at the same time. */
const BATCH = 32;
/** A file too large to be read whole is told by its start, where its format is. */
const HEAD_BYTES = 1024;

export function isJson(file: string) {
  return extname(file).toLowerCase() === ".json";
}

function failed(code: string, message: string): PipelineCheck {
  const problem: PipelineProblem = { level: "error", code, message, path: "" };
  return { ok: false, problems: [problem] };
}

/** A file's text, or only its start when it is larger than a pipeline may be. */
async function readBounded(file: string) {
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    if (size <= MAX_PIPELINE_BYTES) return { isLarge: false, text: await handle.readFile("utf8") };
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    return { isLarge: true, text: buffer.toString("utf8", 0, bytesRead) };
  } finally {
    await handle.close();
  }
}

/** Whether a file means to be a pipeline file. One that is not JSON any more, as after a bad merge, still does. */
function claimsToBePipeline(text: string) {
  if (!text.includes(`"${PIPELINE_FILE_FORMAT}"`)) return false;
  try {
    const data: unknown = JSON.parse(text);
    return typeof data === "object" && data !== null && "format" in data && data.format === PIPELINE_FILE_FORMAT;
  } catch {
    return true;
  }
}

/** Checks one file. Undefined for a file that is not a pipeline file, unless it was asked for by name. */
export async function checkFile(file: string, isNamed = false): Promise<CheckedFile | undefined> {
  try {
    const { isLarge, text } = await readBounded(file);
    if (!isNamed && !claimsToBePipeline(text)) return undefined;
    const check = isLarge
      ? failed("pipeline_too_large", `The pipeline is larger than ${describeBytes(MAX_PIPELINE_BYTES)}.`)
      : checkPipelineFile(text);
    return { file, ...check };
  } catch (reason) {
    // A file removed since it was listed is no pipeline any more.
    if (!isNamed && (reason as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    const message = reason instanceof Error ? reason.message : "The file could not be read.";
    return { file, ...failed("pipeline_unavailable", message) };
  }
}

/** Every `.json` file below a folder. Links are not followed. */
async function jsonFiles(folder: string): Promise<string[]> {
  // A folder this user may not read holds nothing their build can use.
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const path = join(folder, entry.name);
    if (entry.isFile() && isJson(entry.name)) {
      found.push(path);
    } else if (entry.isDirectory() && !entry.name.startsWith(".") && !SKIPPED_FOLDERS.has(entry.name)) {
      found.push(...(await jsonFiles(path)));
    }
  }
  return found;
}

/** Checks each file given, and every pipeline file in each folder given. */
export async function checkPaths(paths: readonly string[]): Promise<CheckedFile[]> {
  const checked: CheckedFile[] = [];
  for (const path of paths) {
    const isFolder = await stat(path).then(
      (stats) => stats.isDirectory(),
      () => false,
    );
    if (!isFolder) {
      checked.push((await checkFile(path, true)) as CheckedFile);
      continue;
    }
    const files = await jsonFiles(path);
    for (let at = 0; at < files.length; at += BATCH) {
      const batch = await Promise.all(files.slice(at, at + BATCH).map((file) => checkFile(file)));
      checked.push(...batch.filter((result) => result !== undefined));
    }
  }
  return checked;
}
