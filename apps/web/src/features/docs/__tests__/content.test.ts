/** The docs have to be right: what they show is checked against the code it speaks of. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_NODES, exportPipelineFile, importPipelineFile } from "@hexlode/format";

import { EXAMPLE_IDS, examplePipeline } from "#/features/docs/examples";
import { DOC_PATHS } from "#/features/docs/paths";
import { settingRows } from "#/features/docs/setting-rows";
import { PRERENDERED_PATHS } from "#/features/seo/files";

const CONTENT = join(import.meta.dirname, "../content");

function fileOf(path: string) {
  const name = path.replace(/^\/docs\/?/, "") || "index";
  const file = join(CONTENT, `${name}.mdx`);
  return existsSync(file) ? file : join(CONTENT, name, "index.mdx");
}

const DOCS = new Map(DOC_PATHS.map((path) => [path, readFileSync(fileOf(path), "utf8")]));
const TEXTS = [...DOCS.values()];
const textOf = (path: string) => DOCS.get(path) ?? "";

/** Every code sample of a language, across the docs. */
function samples(language: string) {
  const fence = new RegExp(`^\`\`\`${language}(?: [^\\n]*)?\\n([\\s\\S]*?)^\`\`\``, "gm");
  return TEXTS.flatMap((doc) => [...doc.matchAll(fence)].map(([, code = ""]) => code));
}

/** The anchors of a page's headings, as Fumadocs names them. */
function anchors(doc: string) {
  return [...doc.matchAll(/^#{2,4} (.+)$/gm)].map(([, heading = ""]) =>
    heading
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replaceAll(" ", "-"),
  );
}

/** The subcommands of `hexlode`, each with its long flags, read from its clap definition. */
function commandLine() {
  const source = readFileSync("../../crates/hexlode-cli/src/cli.rs", "utf8");
  return new Map(
    [...source.matchAll(/^pub struct (\w+)Args \{\n([\s\S]*?)^\}/gm)].map(([, name = "", body = ""]) => {
      const fields = [...body.matchAll(/#\[arg\(([\s\S]*?)\)\]\n\s*pub (\w+):/g)];
      const flags = fields
        .filter(([, options = ""]) => /\blong\b/.test(options))
        .map(([, options = "", field = ""]) => `--${/long = "([\w-]+)"/.exec(options)?.[1] ?? field}`);
      return [name.toLowerCase(), new Set(["--help", ...flags])];
    }),
  );
}

const tableCodes = (doc: string, column: RegExp) => [...doc.matchAll(column)].map(([, code = ""]) => code);

describe("the docs", () => {
  it("have a title and a description on every page, short enough for search results", () => {
    expect(DOCS.size).toBeGreaterThan(15);
    for (const [path, doc] of DOCS) {
      expect(doc, path).toMatch(/^---\ntitle: .{3,60}\ndescription: .{40,170}\n---\n/);
    }
  });

  it("list every page in the sidebar", () => {
    for (const path of DOC_PATHS.filter((page) => page !== "/docs")) {
      const [folder = "", name = "index"] = path.replace("/docs/", "").split("/");
      const meta = join(CONTENT, folder, "meta.json");
      const { pages } = JSON.parse(readFileSync(existsSync(meta) ? meta : join(CONTENT, "meta.json"), "utf8")) as {
        pages: string[];
      };
      expect(pages, path).toContain(existsSync(meta) ? name : folder);
    }
  });

  it("show pipeline files that Hexlode reads", () => {
    const files = samples("json").filter((code) => code.includes('"hexlode-pipeline"'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(importPipelineFile(file).name).toBeTruthy();
  });

  it("show pipelines the Studio opens", () => {
    for (const id of EXAMPLE_IDS) {
      const named = examplePipeline(id);
      expect(importPipelineFile(exportPipelineFile(named)), id).toEqual(named);
    }
  });

  it("have every node with its settings", () => {
    const nodes = textOf("/docs/reference/nodes");
    for (const { type, label } of BUILT_IN_NODES) {
      expect(nodes, label).toContain(`\n### ${label}\n`);
      if (settingRows(type).length > 0) expect(nodes, label).toContain(`<NodeSettings type="${type}" />`);
    }
  });

  it("name only hexlode commands and flags that exist", () => {
    const commands = commandLine();
    expect(commands.get("watch")).toContain("--state");
    const shell = samples("bash").flatMap((code) => code.split("\n"));
    const prose = TEXTS.flatMap((doc) => [...doc.matchAll(/`(hexlode [^`]+)`/g)].map(([, code = ""]) => code));
    const mcp = samples("json").flatMap((code) =>
      code.includes("mcpServers")
        ? Object.values(
            (JSON.parse(code) as { mcpServers: Record<string, { command: string; args: string[] }> }).mcpServers,
          ).map(({ command, args }) => [command, ...args].join(" "))
        : [],
    );
    const lines = [...shell, ...prose, ...mcp].filter((line) => line.startsWith("hexlode "));
    expect(lines.length).toBeGreaterThan(4);
    for (const line of lines) {
      const [, command = "", ...rest] = line.split(" ");
      const flags = commands.get(command);
      expect(flags, line).toBeDefined();
      for (const flag of rest.filter((word) => word.startsWith("--"))) expect(flags, line).toContain(flag);
    }
  });

  it.each(["run", "watch"])("list every option of hexlode %s", (command) => {
    const listed = [...textOf(`/docs/cli/${command}`).matchAll(/^\| .*?`(--[\w-]+)/gm)].map(([, flag]) => flag);
    const flags = [...(commandLine().get(command) ?? [])].filter((flag) => flag !== "--help");
    expect(listed.toSorted()).toEqual(flags.toSorted());
  });

  it("list every error code of the SDK", () => {
    const source = readFileSync("../../packages/sdk/src/constants.ts", "utf8");
    const declared = /ERROR_CODES = \[([\s\S]*?)\]/.exec(source)?.[1] ?? "";
    const codes = tableCodes(declared, /"(\w+)"/g);
    expect(codes).toContain("cancelled");
    expect(tableCodes(textOf("/docs/sdk/run-pipeline"), /^\| `(\w+_\w+|cancelled|disabled)` /gm).toSorted()).toEqual(
      codes.toSorted(),
    );
  });

  it("give the GitHub Action the inputs and outputs it has", () => {
    const action = readFileSync("../../apps/action/action.yml", "utf8");
    const page = textOf("/docs/cli/github-action");
    const block = (name: string, next: string) =>
      new RegExp(`^${name}:\\n([\\s\\S]*?)^${next}:`, "m").exec(action)?.[1] ?? "";
    const keys = (text: string) => tableCodes(text, /^ {2}([\w-]+):$/gm);
    const [, inputTable = "", outputTable = ""] = /## Inputs([\s\S]*?)## Outputs([\s\S]*)/.exec(page) ?? [];
    const inputs = keys(block("inputs", "outputs"));
    expect(tableCodes(inputTable, /^\| `([\w-]+)`/gm).toSorted()).toEqual(inputs.toSorted());
    expect(tableCodes(outputTable, /^\| `([\w-]+)`/gm).toSorted()).toEqual(keys(block("outputs", "runs")).toSorted());

    const step = samples("yaml")
      .map((code) => /apps\/action@.*\n\s*with:\n((?: {10}.*\n)+)/.exec(code)?.[1])
      .find(Boolean);
    const used = tableCodes(step ?? "", /^ {10}([\w-]+):/gm);
    expect(used).toEqual(["pipeline", "inputs", "output"]);
  });

  it("link only to pages and headings of the site that exist", () => {
    const paths = new Set(PRERENDERED_PATHS);
    const links = [...DOCS].flatMap(([from, doc]) =>
      [...doc.matchAll(/(?:\]\(|href=")(\/[^)"#]*)(?:#([^)"]+))?/g)].map(([, to = "", anchor]) => ({
        from,
        to,
        anchor,
      })),
    );
    expect(links.length).toBeGreaterThan(40);
    for (const { from, to, anchor } of links) {
      if (/\.\w+$/.test(to)) expect(existsSync(join("public", to)), `${from} shows ${to}`).toBe(true);
      else expect(paths, `${from} links to ${to}`).toContain(to);
      if (anchor) expect(anchors(textOf(to)), `${from} links to ${to}#${anchor}`).toContain(anchor);
    }
  });
});

describe("settingRows", () => {
  it("says what each setting takes and its default", () => {
    expect(settingRows("resize")).toContainEqual({ name: "longestEdge", values: "1 to 16383", fallback: "1920" });
    expect(settingRows("strip-metadata")).toContainEqual({
      name: "mode",
      values: "all, location, copyright",
      fallback: '"all"',
    });
    expect(settingRows("rotate")).toContainEqual({ name: "rotate", values: "0, 90, 180, 270", fallback: "0" });
  });

  it("names a setting inside another with a dot", () => {
    expect(settingRows("convert")).toContainEqual({ name: "webp.quality", values: "1 to 100", fallback: "82" });
  });

  it("has words for every setting of every node", () => {
    for (const { type } of BUILT_IN_NODES) {
      for (const { name, values } of settingRows(type)) expect(values, `${type}.${name}`).not.toMatch(/^$|undefined/);
    }
  });
});
