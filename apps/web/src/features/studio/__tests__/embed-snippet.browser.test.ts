import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { pipelineLinkUrl, readPipelineLink } from "@hexlode/format";

import { SDK_SCRIPT_URL, dropEmbedSnippet, dropImportSnippet } from "#/features/studio/embed-snippet";

/** The snippet parsed the way a browser reads it inside a page's body. */
function parse(snippet: string) {
  const document = new DOMParser().parseFromString(`<!doctype html><body>${snippet}</body>`, "text/html");
  return document.body;
}

describe("the Drop embed snippet", () => {
  it("holds the SDK’s module script and the element with the pipeline link, name and multiple", async () => {
    const link = await pipelineLinkUrl("https://hexlode.example", {
      name: "Web photos",
      pipeline: {
        nodes: [
          { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
          { id: "output", type: "output", settings: {}, position: { x: 240, y: 0 } },
        ],
        connections: [{ id: "files-out-output", source: "files", sourcePort: "out", target: "output" }],
      },
    });

    const body = parse(dropEmbedSnippet(link));

    expect(body.children).toHaveLength(2);
    const script = body.children[0];
    expect(script?.tagName).toBe("SCRIPT");
    expect(script?.getAttribute("type")).toBe("module");
    expect(script?.getAttribute("src")).toBe(SDK_SCRIPT_URL);
    const drop = body.children[1];
    expect(drop?.tagName).toBe("HEXLODE-DROP");
    expect(drop?.getAttribute("name")).toBe("images");
    expect(drop?.hasAttribute("multiple")).toBe(true);
    expect(drop?.getAttribute("pipeline")).toBe(link);
    const opened = await readPipelineLink(new URL(drop?.getAttribute("pipeline") ?? "").hash, productRegistry);
    expect(opened.name).toBe("Web photos");
    expect(opened.pipeline.nodes.map((node) => node.type)).toEqual(["files", "output"]);
  });

  it("escapes the link so it cannot leave the attribute", () => {
    const hostile = 'https://x.example/tools/shared#1.a"><img src=x onerror=alert(1)>&b';
    const snippet = dropEmbedSnippet(hostile);

    expect(snippet).not.toContain('"><img');
    const body = parse(snippet);
    expect(body.querySelector("img")).toBeNull();
    expect(body.children).toHaveLength(2);
    expect(body.children[1]?.getAttribute("pipeline")).toBe(hostile);
  });

  it("imports the file under the name it is downloaded as", () => {
    expect(dropImportSnippet("Web-photos.hexlode")).toContain('import pipeline from "./Web-photos.hexlode.json";');
  });
});
