/** `checkPipeline` from the package's own entry in Node.js, where a site's tests run. */
import { describe, expect, it } from "vite-plus/test";

import { importPipelineFile, pipelineCode } from "@hexlode/format";

import { checkPipeline } from "#/index";

import web from "./web.json";

const mistyped = JSON.stringify(web).replace('"width":', '"widht":');

describe("checkPipeline", () => {
  it("passes a sound pipeline as data, text and code", async () => {
    const sound = { ok: true, problems: [] };
    expect(await checkPipeline(web)).toEqual(sound);
    expect(await checkPipeline(JSON.stringify(web))).toEqual(sound);
    expect(await checkPipeline(await pipelineCode(importPipelineFile(JSON.stringify(web))))).toEqual(sound);
  });

  it("names a mistyped setting, inside a code too", async () => {
    const problem = expect.objectContaining({ level: "error", code: "unknown_setting" });
    const code = await pipelineCode(importPipelineFile(mistyped));
    for (const pipeline of [mistyped, code]) {
      expect(await checkPipeline(pipeline)).toEqual({ ok: false, problems: [problem] });
    }
  });

  it.each([
    ["nothing", " ", "pipeline_missing"],
    ["a path, which only a page can complete", "/web.json", "pipeline_unavailable"],
    ["a damaged code", "1.____", "link_damaged"],
  ])("reports %s without rejecting", async (_case, pipeline, code) => {
    const { ok, problems } = await checkPipeline(pipeline);
    expect(ok).toBe(false);
    expect(problems.map((problem) => problem.code)).toEqual([code]);
  });
});
