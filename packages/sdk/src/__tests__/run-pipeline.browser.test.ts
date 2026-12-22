import { describe, expect, it } from "vite-plus/test";

import { jsquashCodecs } from "@hexlode/core/codecs";
import { chain, fixtureBytes } from "@hexlode/core/testing";
import { exportPipelineFile, pipelineLinkUrl } from "@hexlode/format";

import { runPipeline } from "#/index";

const RESIZE_TO_WEBP = {
  name: "Resize to WebP",
  pipeline: chain(["resize", { mode: "width", width: 24 }], ["convert", { format: "webp" }]),
};

async function photo(name = "photo.jpg") {
  return new File([await fixtureBytes("photo.jpg")], name, { type: "image/jpeg" });
}

describe("runPipeline", () => {
  it("runs a pipeline link on files and resolves with what it wrote", async () => {
    const link = await pipelineLinkUrl("https://hexlode.example", RESIZE_TO_WEBP);
    const progress: [number, number][] = [];

    const files = await runPipeline([await photo("a.jpg"), await photo("b.jpg")], link, {
      onProgress: (done, total) => progress.push([done, total]),
    });

    expect(files.map(({ name, type }) => [name, type])).toEqual([
      ["a.webp", "image/webp"],
      ["b.webp", "image/webp"],
    ]);
    const pixels = await jsquashCodecs.decode("webp", new Uint8Array(await (files[0] as File).arrayBuffer()));
    expect(pixels.width).toBe(24);
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it("runs the text of a pipeline file", async () => {
    const files = await runPipeline([await photo()], exportPipelineFile(RESIZE_TO_WEBP));
    expect(files.map(({ name }) => name)).toEqual(["photo.webp"]);
  });

  it("rejects with a code when files are refused or the run is stopped", async () => {
    const text = exportPipelineFile(RESIZE_TO_WEBP);
    const notes = new File(["just text"], "notes.txt", { type: "text/plain" });
    await expect(runPipeline([notes], text)).rejects.toMatchObject({ code: "file_type" });
    await expect(runPipeline([], text)).rejects.toMatchObject({ code: "no_files" });
    const stop = new AbortController();
    const stopped = runPipeline([await photo()], text, { signal: stop.signal });
    stop.abort();
    await expect(stopped).rejects.toMatchObject({ code: "cancelled" });
  });
});
