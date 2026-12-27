import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { createId } from "@hexlode/core/engine";
import { BUILT_IN_TOOLS, RETIRED_TOOLS } from "#/features/built-in-tools/tools";
import { DOC_PATHS } from "#/features/docs/paths";
import { GUIDE_PATHS } from "#/features/guides/paths";
import { parseHeaders, parseRedirects, rulePattern } from "#/lib/pages-rules";

const read = (name: string) => readFileSync(join(import.meta.dirname, "../../../public", name), "utf8");
const redirects = parseRedirects(read("_redirects"));
const ruleFor = (path: string) => redirects.find(({ from }) => rulePattern(from).test(path));

describe("public/_redirects", () => {
  it.each(RETIRED_TOOLS)("sends the retired tool %s to the Studio for good", (slug) => {
    expect(ruleFor(`/tools/${slug}`)).toMatchObject({ to: "/studio", status: 301 });
  });

  it("sends every guide that moved to a page that exists, and none that is still there", () => {
    const pages = [...DOC_PATHS, ...GUIDE_PATHS];
    const moved = redirects.filter(({ from }) => /^\/(docs\/)?guides\//.test(from));
    expect(moved).toHaveLength(6);
    for (const { from, to, status } of moved) {
      expect(status, to).toBe(301);
      expect(pages).toContain(to);
      expect(pages).not.toContain(from);
    }
  });

  it("sends Autopilot, which is gone, to the command that watches folders", () => {
    for (const path of ["/autopilot", "/docs/website/autopilot"]) {
      expect(ruleFor(path)).toMatchObject({ to: "/docs/cli/watch", status: 301 });
    }
    expect(DOC_PATHS).toContain("/docs/cli/watch");
  });

  it("serves the app shell for a saved pipeline's tool", () => {
    expect(ruleFor(`/tools/${createId()}`)).toMatchObject({ to: "/app-shell", status: 200 });
  });

  // A rule applies even where a file matches, so it would replace a prerendered page.
  it("leaves every prerendered tool page alone", () => {
    for (const slug of [...BUILT_IN_TOOLS.map((tool) => tool.slug), "shared"]) {
      expect(ruleFor(`/tools/${slug}`), slug).toBeUndefined();
    }
  });
});

describe("public/_headers", () => {
  const rules = parseHeaders(read("_headers"));
  const headersFor = (path: string) =>
    Object.fromEntries(rules.filter(({ from }) => rulePattern(from).test(path)).flatMap(({ headers }) => headers));

  it("keeps build files forever and checks the worker every time", () => {
    expect(headersFor("/assets/index-Ab12.js")["cache-control"]).toContain("immutable");
    expect(headersFor("/sw.js")["cache-control"]).toBe("no-cache");
    expect(headersFor("/schema/pipeline.schema.json")["access-control-allow-origin"]).toBe("*");
    expect(headersFor("/convert")).toEqual({
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "x-frame-options": "SAMEORIGIN",
    });
  });
});
