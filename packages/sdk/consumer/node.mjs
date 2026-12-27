/** The package in Node.js, as in a site's tests or on a server that renders its pages. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { importPipelineFile } from "@hexlode/format";
import { checkPipeline } from "@hexlode/sdk";

const text = await readFile("web.json", "utf8");
assert.deepEqual(await checkPipeline(text), { ok: true, problems: [] });
assert.equal(importPipelineFile(text).name, "Web photos");

const { ok, problems } = await checkPipeline(text.replace('"width":', '"widht":'));
assert.equal(ok, false);
assert.equal(problems[0].path, "pipeline.nodes[1].settings.widht");
