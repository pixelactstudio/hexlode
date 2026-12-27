/** The docs and the guides have to be right: what they show is checked against the code it speaks of. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  BUILT_IN_NODES,
  checkPipelineFile,
  exportPipelineFile,
  importPipelineFile,
  NODE_CATALOGUE,
} from "@hexlode/format";

import { EXAMPLE_IDS, examplePipeline } from "#/features/docs/examples";
import { DOC_PATHS } from "#/features/docs/paths";
import { settingRows } from "#/features/docs/setting-rows";
import { GUIDE_PATHS, GUIDES_INDEX } from "#/features/guides/paths";
import { PRERENDERED_PATHS } from "#/features/seo/files";

const CONTENT = join(import.meta.dirname, "../content");
const GUIDES = join(import.meta.dirname, "../../guides/content");

function fileOf(path: string) {
  const name = path.replace(/^\/docs\/?/, "") || "index";
  const file = join(CONTENT, `${name}.mdx`);
  return existsSync(file) ? file : join(CONTENT, name, "index.mdx");
}

const DOCS = new Map(DOC_PATHS.map((path) => [path, readFileSync(fileOf(path), "utf8")]));
/** The docs and the guides. */
const PAGES = new Map([
  ...DOCS,
  ...GUIDES_INDEX.map(({ slug }) => [`/guides/${slug}`, readFileSync(join(GUIDES, `${slug}.mdx`), "utf8")] as const),
]);
const TEXTS = [...PAGES.values()];
const textOf = (path: string) => PAGES.get(path) ?? "";

/** Every code sample of a language, across the docs and the guides. */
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
    for (const file of files) expect(checkPipelineFile(file)).toEqual({ ok: true, problems: [] });
  });

  it("show pipelines the Studio opens", () => {
    for (const id of EXAMPLE_IDS) {
      const named = examplePipeline(id);
      expect(importPipelineFile(exportPipelineFile(named)), id).toEqual(named);
    }
  });

  it("show settings their node takes", () => {
    const shown = TEXTS.flatMap((doc) => [...doc.matchAll(/^```json title="([\w-]+)"\n([\s\S]*?)^```/gm)]);
    expect(shown.length).toBeGreaterThan(4);
    for (const [, type = "", code = ""] of shown) {
      const settings: unknown = JSON.parse(code);
      expect(NODE_CATALOGUE.get(type)?.parseSettings(settings), type).toMatchObject(settings as object);
    }
  });

  it("have every node with its settings", () => {
    const nodes = [...DOCS].flatMap(([path, doc]) => (path.startsWith("/docs/nodes/") ? doc : [])).join("\n");
    for (const { type, label } of BUILT_IN_NODES) {
      expect(nodes, label).toContain(`\n## ${label}\n`);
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
      if (command === "--help") continue;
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

  it("list every problem a pipeline check reports", () => {
    const sources = ["problems", "check"].map((name) => readFileSync(`../../packages/format/src/${name}.ts`, "utf8"));
    const declared = sources.map((source) => /export type Pipeline\w+Code =([\s\S]*?);/.exec(source)?.[1]).join();
    const codes = tableCodes(declared, /"(\w+)"/g);
    expect(codes).toContain("unknown_setting");
    expect(tableCodes(textOf("/docs/sdk/check"), /^\| `(\w+)` /gm).toSorted()).toEqual(codes.toSorted());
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
    const links = [...PAGES].flatMap(([from, doc]) =>
      [...doc.matchAll(/(?:\]\(|href=")(\/[^)"#]*)(?:#([^)"]+))?/g)].map(([, to = "", anchor]) => ({
        from,
        to,
        anchor,
      })),
    );
    expect(links.length).toBeGreaterThan(60);
    for (const { from, to, anchor } of links) {
      if (/\.\w+$/.test(to)) expect(existsSync(join("public", to)), `${from} shows ${to}`).toBe(true);
      else expect(paths, `${from} links to ${to}`).toContain(to);
      if (anchor) expect(anchors(textOf(to)), `${from} links to ${to}#${anchor}`).toContain(anchor);
    }
  });
});

describe("the docs' and guides' pictures", () => {
  const names = TEXTS.flatMap((doc) => [
    ...tableCodes(doc, /<Shot name="([\w-]+)"/g),
    ...tableCodes(doc, /src: "\/examples\/([\w-]+)\.\w+"/g),
  ]);

  it("exist, and none is left over", () => {
    const covers = GUIDES_INDEX.map(({ cover }) => cover);
    const files = readdirSync("public/examples").map((file) => file.replace(/\.\w+$/, ""));
    expect(files.toSorted()).toEqual([...new Set([...names, ...covers])].toSorted());
  });
});

describe("the guides", () => {
  it("have all their facts, short enough for search results", () => {
    expect(GUIDES_INDEX.length).toBeGreaterThan(5);
    for (const { slug, title, description, topic, date, coverAlt, steps } of GUIDES_INDEX) {
      expect(title.length, slug).toBeLessThanOrEqual(65);
      expect(description.length, slug).toBeGreaterThan(80);
      expect(description.length, slug).toBeLessThanOrEqual(170);
      expect(topic, slug).toBeTruthy();
      expect(coverAlt, slug).toBeTruthy();
      expect(new Date(date).toISOString().slice(0, 10), slug).toBe(date);
      expect(steps.length, slug).toBeGreaterThan(2);
      for (const step of steps) expect(NODE_CATALOGUE.get(step), `${slug}: ${step}`).toBeDefined();
    }
    expect(new Set(GUIDE_PATHS).size).toBe(GUIDE_PATHS.length);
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
