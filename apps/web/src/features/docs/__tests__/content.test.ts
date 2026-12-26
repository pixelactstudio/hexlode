/** The code the docs show has to work: it is checked against the code it speaks of. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { importPipelineFile } from "@hexlode/format";

import { GUIDE_SLUGS } from "#/features/docs/constants";
import { GUIDES, SDK_DOC } from "#/features/docs/content";
import { PRERENDERED_PATHS } from "#/features/seo/files";

const DOCS = [SDK_DOC, ...Object.values(GUIDES)];

/** Every code sample of a language, across the docs. */
function samples(language: string) {
  const fence = new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, "gm");
  return DOCS.flatMap((doc) => [...doc.matchAll(fence)].map(([, code = ""]) => code));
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

describe("the docs", () => {
  it("have text for every guide, under a heading", () => {
    for (const slug of GUIDE_SLUGS) expect(GUIDES[slug], slug).toMatch(/^## /);
  });

  it("show pipeline files that Hexlode reads", () => {
    const files = samples("json").filter((code) => code.includes('"hexlode-pipeline"'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(importPipelineFile(file).name).toBeTruthy();
  });

  it("name only hexlode commands and flags that exist", () => {
    const commands = commandLine();
    expect(commands.get("watch")).toContain("--state");
    const shell = samples("bash").flatMap((code) => code.split("\n"));
    const prose = DOCS.flatMap((doc) => [...doc.matchAll(/`(hexlode [^`]+)`/g)].map(([, code = ""]) => code));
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

  it("give the GitHub Action only inputs it has", () => {
    const action = readFileSync("../../apps/action/action.yml", "utf8");
    const declared = /^inputs:\n([\s\S]*?)^outputs:/m.exec(action)?.[1] ?? "";
    const inputs = [...declared.matchAll(/^ {2}([\w-]+):$/gm)].map(([, name]) => name);
    const step = samples("yaml")
      .map((code) => /apps\/action@.*\n\s*with:\n((?: {10}.*\n)+)/.exec(code)?.[1])
      .find(Boolean);
    const used = [...(step ?? "").matchAll(/^ {10}([\w-]+):/gm)].map(([, name]) => name);
    expect(used).toEqual(["pipeline", "inputs", "output"]);
    for (const name of used) expect(inputs).toContain(name);
  });

  it("link only to pages of the site that exist", () => {
    const paths = new Set(PRERENDERED_PATHS);
    const links = DOCS.flatMap((doc) => [...doc.matchAll(/\]\((\/[^)#]*)/g)].map(([, path = ""]) => path));
    expect(links.length).toBeGreaterThan(5);
    for (const link of links) expect(paths, link).toContain(link);
  });
});
