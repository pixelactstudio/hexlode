#!/usr/bin/env node
/**
 * `hexlode-sdk check`: checks a project's pipeline files, before a build or in CI. Exits with 1 when
 * one has an error or none is found, and with 2 when it was called wrongly.
 */
import { relative } from "node:path";
import { parseArgs } from "node:util";

import { checkPaths } from "#/check-files";
import { problemLines } from "#/problems";

const USAGE = `Usage: hexlode-sdk check [files or folders...]

Checks Hexlode pipeline files. In a folder it finds them by what they hold and skips hidden folders,
node_modules, dist, build, out and coverage. Without a path it checks the current folder.`;

async function check(paths: string[]) {
  const checked = await checkPaths(paths.length > 0 ? paths : ["."]);
  if (checked.length === 0) {
    console.error("No pipeline file was found.");
    return 1;
  }
  for (const { file, ok, problems } of checked) {
    const lines = [`${ok ? "ok  " : "FAIL"} ${relative("", file) || file}`, ...problemLines(problems)];
    // oxlint-disable-next-line no-console -- What the command is for.
    console.log(lines.join("\n"));
  }
  const failed = checked.filter(({ ok }) => !ok).length;
  const count = `${checked.length} pipeline ${checked.length === 1 ? "file" : "files"} checked`;
  // oxlint-disable-next-line no-console -- What the command is for.
  console.log(failed > 0 ? `${count}, ${failed} with errors.` : `${count}, no errors.`);
  return failed > 0 ? 1 : 0;
}

async function main() {
  let command: string | undefined;
  let paths: string[];
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: { help: { type: "boolean", short: "h" } },
    });
    if (values.help) {
      // oxlint-disable-next-line no-console -- What the option is for.
      console.log(USAGE);
      return 0;
    }
    [command, ...paths] = positionals;
  } catch (reason) {
    console.error(`${reason instanceof Error ? reason.message : String(reason)}\n\n${USAGE}`);
    return 2;
  }
  if (command === "check") return check(paths);
  console.error(USAGE);
  return 2;
}

process.exitCode = await main();
