import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { checkFile, checkPaths } from "#/check-files";
import { MAX_PIPELINE_BYTES } from "#/constants";

import web from "./web.json";

const SOUND = JSON.stringify(web);

let folder = "";

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "hexlode-check-"));
});

afterEach(() => rm(folder, { recursive: true, force: true }));

async function write(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, name)), { recursive: true });
    await writeFile(join(folder, name), text);
  }
}

async function verdicts(...paths: string[]) {
  const checked = await checkPaths(paths.map((path) => join(folder, path)));
  return checked.map(({ file, ok }) => [relative(folder, file).replaceAll("\\", "/"), ok]);
}

describe("checkPaths", () => {
  it("finds the pipeline files in a folder by what they hold", async () => {
    await write({
      "public/web.json": SOUND,
      "src/pipelines/avatar.json": SOUND,
      "package.json": '{ "name": "site" }',
      "src/words.json": '["hexlode-pipeline"]',
      "readme.md": SOUND,
    });
    expect(await verdicts(".")).toEqual([
      ["public/web.json", true],
      ["src/pipelines/avatar.json", true],
    ]);
  });

  it("leaves installed packages, build output and hidden folders alone", async () => {
    await write({
      "node_modules/x/web.json": SOUND,
      "dist/web.json": SOUND,
      ".next/web.json": SOUND,
      "web.json": SOUND,
    });
    expect(await verdicts(".")).toEqual([["web.json", true]]);
  });

  it("still finds a pipeline file that a bad merge left as broken JSON", async () => {
    await write({ "web.json": `<<<<<<< HEAD\n${SOUND}` });
    expect(await verdicts(".")).toEqual([["web.json", false]]);
  });

  it("fails a file given by name that is not a pipeline file, or not there", async () => {
    await write({ "package.json": '{ "name": "site" }' });
    expect(await verdicts("package.json", "nowhere.json")).toEqual([
      ["package.json", false],
      ["nowhere.json", false],
    ]);
  });
});

describe("checkFile", () => {
  it("refuses a file over the limit without reading it all", async () => {
    await write({ "web.json": SOUND + " ".repeat(MAX_PIPELINE_BYTES) });
    const checked = await checkFile(join(folder, "web.json"));
    expect(checked?.problems.map(({ code }) => code)).toEqual(["pipeline_too_large"]);
  });

  it("has nothing to say about a file that is gone", async () => {
    expect(await checkFile(join(folder, "web.json"))).toBeUndefined();
  });
});
