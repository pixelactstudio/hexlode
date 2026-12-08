import { describe, expect, it } from "vite-plus/test";

import { type HubPipelineFile, PIPELINE_FILE_MAX_BYTES } from "@hexlode/api-contract/client";

import { fromHubPipelineFile, HubPipelineFileError, toHubPipelineFile } from "#/features/hub/hub-pipeline-file";
import { openHubPipeline } from "#/features/hub/open-hub-pipeline";
import { productRegistry } from "@hexlode/core/nodes";
import { exportPipelineFile, type NamedPipeline, PipelineFileError, pipelineFileData } from "@hexlode/format";

import { webReadyPhotos } from "./fixtures";
import { GLOW_SHA, withCustomNode } from "./hub-custom-nodes";

const named = webReadyPhotos();

/** The template as a tool that pins the width of its Resize node. */
function asTool(): NamedPipeline {
  const resize = named.pipeline.nodes.find((node) => node.type === "resize");
  if (!resize) throw new Error("The template has no Resize node");
  return {
    ...named,
    tool: { title: "Web-ready", pinned: [{ node: resize.id, setting: "longestEdge", label: "Size" }] },
  };
}

describe("the Hub pipeline file", () => {
  it("is the .hexlode file the app writes", () => {
    const file = toHubPipelineFile(named);
    expect(file).toEqual(JSON.parse(exportPipelineFile(named)));
    expect(file.pipeline.nodes.map((node) => node.type)).toEqual([
      "files",
      "rotate",
      "resize",
      "strip-metadata",
      "convert",
      "output",
    ]);
    expect(file.pipeline.connections).toHaveLength(5);
  });

  it("keeps the tool and the custom nodes the pipeline needs", () => {
    const tool = asTool();
    const requires = { customNodes: [{ id: "posterize", sha256: "a".repeat(64) }] };
    const file = toHubPipelineFile({ ...tool, requires });
    expect(file.tool).toEqual(tool.tool);
    expect(file.requires).toEqual(requires);
  });

  it("reads a Hub file back as the same pipeline, pins included", () => {
    const tool = asTool();
    const back = fromHubPipelineFile(toHubPipelineFile(tool), productRegistry);
    expect(back.name).toBe(named.name);
    expect(back.tool).toEqual(tool.tool);
    expect(back.pipeline.connections).toEqual(named.pipeline.connections);
    expect(back.pipeline.nodes.map(({ id, type, settings }) => ({ id, type, settings }))).toEqual(
      named.pipeline.nodes.map(({ id, type, settings }) => ({ id, type, settings })),
    );
  });

  it("refuses a pipeline larger than the Hub accepts", () => {
    const heavy = {
      name: "Heavy",
      pipeline: {
        ...named.pipeline,
        nodes: named.pipeline.nodes.map((node, index) =>
          index === 0 ? { ...node, settings: { logo: "x".repeat(PIPELINE_FILE_MAX_BYTES) } } : node,
        ),
      },
    };
    expect(() => toHubPipelineFile(heavy)).toThrow(HubPipelineFileError);
  });

  it("opens a pipeline that uses a custom node from the Hub, with the modules it requires", () => {
    const opened = openHubPipeline(toHubPipelineFile(withCustomNode()));
    expect(opened.requires).toEqual({ customNodes: [{ id: "soft-glow@1.0.0", sha256: GLOW_SHA }] });
    expect(opened.pipeline.nodes.find((node) => node.type === `custom:${GLOW_SHA}`)?.settings).toEqual({ amount: 0.5 });
    expect(opened.pipeline.connections).toEqual(named.pipeline.connections);
  });

  it("opens a pipeline of built-in nodes as before", () => {
    const opened = openHubPipeline(toHubPipelineFile(named));
    expect(opened.pipeline.nodes.map((node) => node.type)).toEqual(named.pipeline.nodes.map((node) => node.type));
    expect(opened.requires).toBeUndefined();
  });

  it("refuses a pipeline that uses a custom node it does not list", () => {
    const file = pipelineFileData(withCustomNode(GLOW_SHA, false)) as HubPipelineFile;
    expect(() => openHubPipeline(file)).toThrow(PipelineFileError);
  });
});
