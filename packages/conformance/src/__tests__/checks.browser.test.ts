/** The browser's checker against `checks.json`, which holds the native engine to the same verdicts. */
import { describe, expect, it } from "vite-plus/test";

import { checkPipelineFile, importPipelineFile } from "@hexlode/format";

import checks from "../../checks.json";

const textOf = (file: unknown) => (typeof file === "string" ? file : JSON.stringify(file));

describe("checks.json", () => {
  it.each(checks.refused)("refuses $name", ({ code, file }) => {
    expect(() => importPipelineFile(textOf(file))).toThrow(expect.objectContaining({ code }));
    const { ok, problems } = checkPipelineFile(textOf(file));
    expect(ok).toBe(false);
    expect(problems.map((problem) => problem.code)).toContain(code);
  });

  it.each(checks.accepted)("accepts $name", ({ ignored, file }) => {
    expect(() => importPipelineFile(textOf(file))).not.toThrow();
    const { problems } = checkPipelineFile(textOf(file));
    expect(problems.map(({ code, path }) => [code, path])).toEqual(ignored.map((path) => ["unknown_setting", path]));
  });
});
