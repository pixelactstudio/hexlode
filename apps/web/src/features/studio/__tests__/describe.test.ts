import { describe, expect, it } from "vite-plus/test";

import { COMPOSE_PIPELINE_MAX_NODES } from "@hexlode/api-contract/client";
import { productRegistry } from "@hexlode/core/nodes";
import { type NamedPipeline, PIPELINE_FILE_FORMAT, PIPELINE_FILE_VERSION, PipelineFileError } from "@hexlode/format";

import { ApiError } from "#/features/api/errors";
import { describeFailure, describeRequestPipeline, describeWait, openComposed } from "#/features/studio/describe";

const PIPELINE: NamedPipeline = {
  name: "Shop photos",
  pipeline: {
    nodes: [
      { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
      { id: "output", type: "output", settings: {}, position: { x: 240, y: 0 } },
    ],
    connections: [{ id: "files-out-output", source: "files", sourcePort: "out", target: "output" }],
  },
};

function apiError(
  status: number,
  code: string,
  message = "Message from the API",
  retryAfterSeconds: number | null = null,
) {
  return new ApiError({ status, code, message, retryAfterSeconds });
}

describe("describeRequestPipeline", () => {
  it("sends nothing for an empty canvas and the pipeline otherwise", () => {
    expect(describeRequestPipeline({ name: "Untitled pipeline", pipeline: { nodes: [], connections: [] } })).toEqual({
      ok: true,
      pipeline: undefined,
    });
    expect(describeRequestPipeline(PIPELINE)).toEqual({ ok: true, pipeline: PIPELINE });
  });

  it("refuses custom nodes and pipelines over the limits before asking the API", () => {
    const custom = describeRequestPipeline({
      ...PIPELINE,
      requires: { customNodes: [{ id: "ada/halftone", sha256: "a".repeat(64) }] },
    });
    expect(custom.ok).toBe(false);
    if (!custom.ok) expect(custom.failure.message).toContain("built-in nodes only");

    const many = describeRequestPipeline({
      name: "Many",
      pipeline: {
        nodes: Array.from({ length: COMPOSE_PIPELINE_MAX_NODES + 1 }, (_, index) => ({
          id: `rotate-${index}`,
          type: "rotate",
          settings: {},
          position: { x: index, y: 0 },
        })),
        connections: [],
      },
    });
    expect(many.ok).toBe(false);
    if (!many.ok) expect(many.failure.kind).toBe("invalid");

    const heavy = describeRequestPipeline({
      ...PIPELINE,
      pipeline: {
        ...PIPELINE.pipeline,
        nodes: [
          { id: "mark", type: "image-watermark", settings: { logo: "x".repeat(70_000) }, position: { x: 0, y: 0 } },
        ],
      },
    });
    expect(heavy.ok).toBe(false);
  });
});

describe("openComposed", () => {
  it("opens the composed file as a pipeline, with its tool", () => {
    const named = openComposed(
      {
        summary: "Passes the files through.",
        pipeline: {
          format: PIPELINE_FILE_FORMAT,
          version: PIPELINE_FILE_VERSION,
          name: "Pass through",
          pipeline: PIPELINE.pipeline,
          tool: { title: "Pass through", pinned: [] },
        },
      },
      productRegistry,
    );
    expect(named.name).toBe("Pass through");
    expect(named.pipeline.connections).toEqual(PIPELINE.pipeline.connections);
    expect(named.tool).toEqual({ title: "Pass through", pinned: [] });
  });

  it("throws a PipelineFileError for nodes this app does not know", () => {
    expect(() =>
      openComposed(
        {
          summary: "x",
          pipeline: {
            format: PIPELINE_FILE_FORMAT,
            version: PIPELINE_FILE_VERSION,
            name: "Future",
            pipeline: {
              nodes: [{ id: "n", type: "from-the-future", settings: {}, position: { x: 0, y: 0 } }],
              connections: [],
            },
          },
        },
        productRegistry,
      ),
    ).toThrow(PipelineFileError);
  });
});

describe("describeWait", () => {
  it("says how long until more prompts, in words", () => {
    expect(describeWait(30)).toBe("in a minute");
    expect(describeWait(20 * 60)).toBe("in 20 minutes");
    expect(describeWait(60 * 60)).toBe("in 60 minutes");
    expect(describeWait(3 * 3600 + 600)).toBe("in about 3 hours");
    expect(describeWait(null)).toBe("tomorrow");
  });
});

describe("describeFailure", () => {
  it("names each failure of the compose route", () => {
    expect(describeFailure(apiError(401, "UNAUTHORIZED")).kind).toBe("signed_out");

    const quota = describeFailure(apiError(429, "COMPOSE_QUOTA_EXCEEDED", "Used up", 2 * 3600));
    expect(quota).toEqual({
      kind: "quota",
      message: "You have used today's Describe prompts. More are available in about 2 hours.",
    });

    expect(describeFailure(apiError(404, "NOT_FOUND"))).toEqual({
      kind: "unavailable",
      message: "Describe is not set up on this server.",
    });
    expect(describeFailure(apiError(503, "COMPOSE_UNAVAILABLE", "Try again in a few minutes."))).toEqual({
      kind: "unavailable",
      message: "Try again in a few minutes.",
    });
    expect(describeFailure(apiError(503, "COMPOSE_FAILED", "Describe it differently."))).toEqual({
      kind: "failed",
      message: "Describe it differently.",
    });
    expect(describeFailure(apiError(400, "VALIDATION_FAILED", "Too long"))).toEqual({
      kind: "invalid",
      message: "Too long",
    });
    expect(describeFailure(apiError(0, "ABORTED")).kind).toBe("cancelled");
    expect(describeFailure(apiError(0, "TIMEOUT", "Took too long")).kind).toBe("failed");
    expect(describeFailure(new PipelineFileError("Unknown node.", "unknown_nodes")).message).toContain(
      "cannot open the composed pipeline",
    );
  });
});
