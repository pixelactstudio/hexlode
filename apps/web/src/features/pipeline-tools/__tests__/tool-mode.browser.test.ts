/**
 * Tool mode end to end: a pipeline shared as a tool shows only its pinned settings, and a run
 * uses the values a visitor changed while the pipeline it came with stays as it was.
 */
import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { chain, decodeFile, pngInput, run, solidPixels } from "@hexlode/core/testing";
import { type NamedPipeline, pipelineLinkPayload, readPipelineLink } from "@hexlode/format";

import { toolFields, withPinnedValue } from "#/features/pipeline-tools/pins";

// Files → Resize → Convert → Output, with ids files-0, resize-1, convert-2 and out.
const pipeline = chain(["resize", { mode: "width", width: 64 }], ["convert", { format: "webp" }]);

const named: NamedPipeline = {
  name: "Small WebP",
  pipeline,
  tool: {
    title: "Small WebP",
    description: "Pick a width.",
    pinned: [{ node: "resize-1", setting: "width", label: "Width in pixels" }],
  },
};

describe("tool mode", () => {
  it("opens from a link with only the pinned settings, and runs with a changed value", async () => {
    const opened = await readPipelineLink(await pipelineLinkPayload(named), productRegistry);
    const fields = toolFields(opened, productRegistry);
    expect(fields.map(({ label, value }) => [label, value])).toEqual([["Width in pixels", 64]]);
    const [width] = fields;
    if (!width) throw new Error("No pinned field");

    const changed = withPinnedValue(opened.pipeline, productRegistry, width.pin, 32);
    const input = await pngInput("wide.png", solidPixels(100, 50, [0, 128, 255, 255]));
    const result = await run(changed, [input]);
    expect(result.result.status).toBe("complete");
    const [file] = result.files("out");
    if (!file) throw new Error("Nothing was delivered");
    expect(file.name).toBe("wide.webp");
    expect(await decodeFile(file.bytes)).toMatchObject({ format: "webp", width: 32, height: 16 });

    // The pipeline from the link is untouched, so the next visitor gets the tool as shared.
    const again = await run(opened.pipeline, [input]);
    const [original] = again.files("out");
    if (!original) throw new Error("Nothing was delivered");
    expect(await decodeFile(original.bytes)).toMatchObject({ width: 64, height: 32 });
  });
});
