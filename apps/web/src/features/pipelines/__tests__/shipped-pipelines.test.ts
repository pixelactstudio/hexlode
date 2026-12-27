/** Every pipeline the website itself gives people passes the check it asks them to run. */
import { describe, expect, it } from "vite-plus/test";

import { checkPipelineFile, type Pipeline, pipelineFileData } from "@hexlode/format";

import { BUILT_IN_TOOLS } from "#/features/built-in-tools/tools";
import { EXAMPLE_IDS, examplePipeline } from "#/features/docs/examples";
import { TEMPLATES } from "#/features/pipelines/templates";
import { QUICK_TOOL_DEFINITIONS, quickToolPipeline } from "#/features/quick-tools/tools";

const shipped: [name: string, pipeline: Pipeline][] = [
  ...TEMPLATES.map(({ id, pipeline }): [string, Pipeline] => [`template ${id}`, pipeline]),
  ...BUILT_IN_TOOLS.map(({ slug, pipeline }): [string, Pipeline] => [`tool ${slug}`, pipeline]),
  ...Object.entries(QUICK_TOOL_DEFINITIONS).map(([tool, { defaults }]): [string, Pipeline] => [
    `quick tool ${tool}`,
    quickToolPipeline(tool as never, defaults as never),
  ]),
  ...EXAMPLE_IDS.map((id): [string, Pipeline] => [`example ${id}`, examplePipeline(id).pipeline]),
];

describe("the pipelines Hexlode ships", () => {
  it.each(shipped)("%s has no problems", (name, pipeline) => {
    expect(checkPipelineFile(pipelineFileData({ name, pipeline }))).toEqual({ ok: true, problems: [] });
  });
});
