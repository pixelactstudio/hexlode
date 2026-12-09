import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { ErrorResponseSchema, HubPipelinePageSchema, PAGE_LIMIT_MAX } from "../client";

const SOURCE_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IMPORT_PATTERN = /^\s*(?:import|export)\s[^;]*?from\s+"([^"]+)";/gms;

/** Every module `client.ts` reaches, with the package specifiers each one imports. */
function importGraph(entry: string) {
  const seen = new Map<string, string[]>();
  const pending = [resolve(SOURCE_DIRECTORY, entry)];
  while (pending.length > 0) {
    const file = pending.pop();
    if (!file || seen.has(file)) continue;
    const packages: string[] = [];
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(IMPORT_PATTERN)) {
      if (!specifier) continue;
      if (specifier.startsWith(".")) pending.push(resolve(dirname(file), `${specifier}.ts`));
      else packages.push(specifier);
    }
    seen.set(file, packages);
  }
  return seen;
}

describe("the client entry", () => {
  it("reaches no module that imports Hono or the Hono OpenAPI app", () => {
    const graph = importGraph("client.ts");
    expect(graph.size).toBeGreaterThan(5);
    const packages = new Set([...graph.values()].flat());
    // `@hexlode/format` is plain zod with no server code; the pipeline file schema comes from it.
    expect([...packages].toSorted()).toEqual(["@asteasolutions/zod-to-openapi", "@hexlode/format", "zod"]);
  });

  it("exports the schemas the web app parses responses with", () => {
    expect(PAGE_LIMIT_MAX).toBeGreaterThan(0);
    expect(ErrorResponseSchema.parse({ error: { code: "NOT_FOUND", message: "Not found" } })).toEqual({
      error: { code: "NOT_FOUND", message: "Not found" },
    });
    expect(HubPipelinePageSchema.safeParse({ items: [], nextCursor: null }).success).toBe(true);
    expect(HubPipelinePageSchema.safeParse({ items: [], nextCursor: null, extra: 1 }).success).toBe(false);
  });
});
