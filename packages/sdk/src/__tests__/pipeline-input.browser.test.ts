/** Every form a page can give a pipeline in, beyond a link and the text of an inline script. */
import { afterEach, describe, expect, it } from "vite-plus/test";

import { jsquashCodecs } from "@hexlode/core/codecs";
import { fixtureBytes } from "@hexlode/core/testing";
import { bytesToBase64, importPipelineFile, MAX_PIPELINE_LINK_PAYLOAD, pipelineCode } from "@hexlode/format";

import { runPipeline } from "#/index";

import web from "./web.hexlode.json";

async function photo() {
  return new File([await fixtureBytes("photo.jpg")], "photo.jpg", { type: "image/jpeg" });
}

async function width(file: File | undefined) {
  if (!file) throw new Error("Nothing was written.");
  return (await jsquashCodecs.decode("webp", new Uint8Array(await file.arrayBuffer()))).width;
}

/** The pipeline with a logo large enough that its code is far past what a link may carry. */
async function longCode() {
  // Random bytes, which do not compress. The browser fills at most 64 KiB at a time.
  const bytes = new Uint8Array(300_000);
  for (let at = 0; at < bytes.length; at += 65_536) crypto.getRandomValues(bytes.subarray(at, at + 65_536));
  const data = bytesToBase64(bytes);
  const named = importPipelineFile(JSON.stringify(web));
  const logo = {
    id: "logo",
    type: "image-watermark",
    settings: { logo: { name: "logo.png", data, width: 500, height: 500 } },
    position: { x: 0, y: 200 },
  };
  return pipelineCode({
    ...named,
    pipeline: { ...named.pipeline, nodes: [...named.pipeline.nodes, logo] },
    tool: { title: "Long", pinned: [{ node: "resize", setting: "width", label: "Width" }] },
  });
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("runPipeline", () => {
  it("runs a .hexlode file imported as data", async () => {
    const files = await runPipeline([await photo()], web);
    expect(await width(files[0])).toBe(24);
  });

  it("refuses data that is not a pipeline, which its type already says", async () => {
    const files = [await photo()];
    // @ts-expect-error: a pipeline has a format, a version and its nodes.
    const run = runPipeline(files, { name: "Not a pipeline" });
    await expect(run).rejects.toMatchObject({ code: "pipeline_invalid" });
  });

  it("refuses a code too long to unpack to a pipeline, without unpacking it", async () => {
    const run = runPipeline([await photo()], `1.${"a".repeat(4_000_000)}`);
    await expect(run).rejects.toMatchObject({ code: "pipeline_too_large" });
  });
});

describe("<hexlode-drop> pipelines", () => {
  it.each([
    ["set as data", (drop: HTMLElementTagNameMap["hexlode-drop"]) => (drop.pipeline = web)],
    [
      "as the file's text in the attribute, as a server-rendered page writes it",
      (drop: HTMLElementTagNameMap["hexlode-drop"]) => drop.setAttribute("pipeline", JSON.stringify(web)),
    ],
  ])("runs a pipeline %s", async (_case, give) => {
    const drop = document.createElement("hexlode-drop");
    give(drop);
    document.body.append(drop);
    expect(drop.getAttribute("pipeline")).not.toContain("[object");
    expect(await width((await drop.process([await photo()]))[0])).toBe(24);
  });

  it("loads a pipeline code far longer than a link may be, from the attribute", async () => {
    const code = await longCode();
    expect(code.length).toBeGreaterThan(MAX_PIPELINE_LINK_PAYLOAD * 10);
    const drop = document.createElement("hexlode-drop");
    drop.setAttribute("pipeline", code);
    document.body.append(drop);
    // Its pinned setting shows once it is read.
    await expect.poll(() => drop.shadowRoot?.querySelector("fieldset")?.textContent).toBe("Width");
  });
});
