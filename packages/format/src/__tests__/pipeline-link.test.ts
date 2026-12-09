import { describe, expect, it } from "vite-plus/test";

import { bytesToBase64Url } from "../base64.ts";
import { PIPELINE_LINK_PATH } from "../constants.ts";
import { PipelineLinkTooLong, pipelineLinkPayload, pipelineLinkUrl, readPipelineLink } from "../pipeline-link.ts";
import type { NamedPipeline } from "../types.ts";

import { chain, SHA, WEB_READY } from "./sample.ts";

const ORIGIN = "https://hexlode.damnlabs.com";

const SAMPLES: [string, NamedPipeline][] = [
  ["a plain pipeline", { name: "Web-ready photos", pipeline: WEB_READY }],
  [
    "a pipeline with a tool",
    {
      name: "Thumbnails",
      pipeline: chain(["crop", { aspect: "1:1" }], ["resize", { longestEdge: 400 }], ["output"]),
      tool: {
        title: "Square thumbnails",
        description: "Crops to a square and shrinks.",
        pinned: [{ node: "n1", setting: "longestEdge", label: "Size" }],
      },
    },
  ],
  [
    "a pipeline with a custom node",
    {
      name: "Glow",
      pipeline: {
        nodes: [
          { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
          { id: "glow", type: `custom:${SHA}`, settings: { radius: 3 }, position: { x: 300, y: 0 } },
        ],
        connections: [{ id: "c", source: "files", sourcePort: "out", target: "glow" }],
      },
      requires: { customNodes: [{ id: "@someone/glow@1.0.0", sha256: SHA }] },
      tool: { title: "Glow", pinned: [{ node: "glow", setting: "radius" }] },
    },
  ],
];

async function deflate(text: string) {
  return new Uint8Array(
    await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer(),
  );
}

describe("pipeline links", () => {
  it.each(SAMPLES)("carry %s unchanged", async (_case, named) => {
    const url = await pipelineLinkUrl(ORIGIN, named);
    expect(await readPipelineLink(new URL(url).hash)).toEqual(named);
  });

  it("open the shared pipeline tool page and keep the pipeline after the #", async () => {
    const url = new URL(await pipelineLinkUrl(ORIGIN, { name: "x", pipeline: WEB_READY }));
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe(PIPELINE_LINK_PATH);
    expect(url.search).toBe("");
    // Only characters that survive chat apps, email and address bars unescaped.
    expect(url.hash).toMatch(/^#[A-Za-z0-9._-]+$/);
  });

  it("stay short enough to paste into a chat", async () => {
    for (const [, named] of SAMPLES) {
      expect((await pipelineLinkUrl(ORIGIN, named)).length).toBeLessThan(1500);
    }
  });

  it("still open when they carry a version 1 pipeline file", async () => {
    const v1 = JSON.stringify({ format: "hexlode-pipeline", version: 1, name: "Old", pipeline: WEB_READY });
    expect(await readPipelineLink(`#1.${bytesToBase64Url(await deflate(v1))}`)).toEqual({
      name: "Old",
      pipeline: WEB_READY,
    });
  });

  it("refuse a pipeline too large for a link, such as one with a big logo", async () => {
    // A logo is already compressed, so it stays large: pseudo-random base64 behaves the same.
    let seed = 1;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const logo = Array.from({ length: 60_000 }, () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return alphabet[Math.floor(seed / 65_536) % 64];
    }).join("");
    const pipeline = chain(["image-watermark", { logo: { name: "logo.png", type: "image/png", data: logo } }]);
    await expect(pipelineLinkPayload({ name: "Big logo", pipeline })).rejects.toBeInstanceOf(PipelineLinkTooLong);
  });

  it("say a cut-off link is damaged", async () => {
    const hash = new URL(await pipelineLinkUrl(ORIGIN, { name: "x", pipeline: WEB_READY })).hash;
    await expect(readPipelineLink(hash.slice(0, Math.floor(hash.length / 2)))).rejects.toThrow(
      expect.objectContaining({
        name: "PipelineFileError",
        message: "This link is damaged or incomplete. Ask for it again.",
      }),
    );
  });

  it.each(["", "#"])("say %j has no pipeline in it", async (hash) => {
    await expect(readPipelineLink(hash)).rejects.toThrow(
      expect.objectContaining({
        name: "PipelineFileError",
        code: "link_empty",
        message: "This link has no pipeline in it.",
      }),
    );
  });

  it.each(["#abc", "#0.abc", "#.abc"])("call %j damaged", async (hash) => {
    await expect(readPipelineLink(hash)).rejects.toThrow(expect.objectContaining({ code: "link_damaged" }));
  });

  it("say a link from a newer Hexlode needs a newer version", async () => {
    await expect(readPipelineLink("#9.abc")).rejects.toThrow(
      expect.objectContaining({
        name: "PipelineFileError",
        code: "link_newer_version",
        message: "This link was made by a newer version of Hexlode.",
      }),
    );
  });

  it("check the pipeline they carry like a pipeline file", async () => {
    const payload = await pipelineLinkPayload({ name: "Odd", pipeline: chain(["teleport"]) });
    await expect(readPipelineLink(`#${payload}`)).rejects.toThrow(
      "This pipeline uses nodes this version of Hexlode does not have: teleport.",
    );
  });

  it("refuse a bad pin like a pipeline file", async () => {
    const named = {
      name: "Pins",
      pipeline: WEB_READY,
      tool: { title: "T", pinned: [{ node: "n0", setting: "nope" }] },
    };
    const payload = await pipelineLinkPayload(named);
    await expect(readPipelineLink(`#${payload}`)).rejects.toThrow(expect.objectContaining({ code: "invalid_pin" }));
  });

  it("call a link that unpacks to something other than a pipeline file damaged", async () => {
    const packed = await deflate(JSON.stringify({ format: "something-else" }));
    await expect(readPipelineLink(`#1.${bytesToBase64Url(packed)}`)).rejects.toThrow(
      expect.objectContaining({ code: "link_damaged" }),
    );
  });

  it("call a link that unpacks to text that is not UTF-8 damaged", async () => {
    const packed = new Uint8Array(
      await new Response(
        new Blob([new Uint8Array([0xff, 0xfe, 0xfd])]).stream().pipeThrough(new CompressionStream("deflate-raw")),
      ).arrayBuffer(),
    );
    await expect(readPipelineLink(`#1.${bytesToBase64Url(packed)}`)).rejects.toThrow(
      expect.objectContaining({ code: "link_damaged" }),
    );
  });
});
