import { describe, expect, it } from "vite-plus/test";

import { pageShape } from "#/features/app-shell/pages";

describe("pageShape", () => {
  it("knows the Studio, with or without a trailing slash", () => {
    expect(pageShape("/studio")).toBe("studio");
    expect(pageShape("/studio/")).toBe("studio");
  });

  it("gives every kind of tool page the wide shape", () => {
    for (const path of ["/convert", "/strip-metadata/", "/tools/jpg-to-pdf", "/tools/shared"]) {
      expect(pageShape(path), path).toBe("tool");
    }
  });

  it("gives the docs their own shape", () => {
    for (const path of ["/docs", "/docs/", "/docs/sdk/styling"]) expect(pageShape(path), path).toBe("docs");
  });

  it("keeps the other pages in the column", () => {
    for (const path of ["/", "/privacy", "/autopilot", "/studio-notes", "/docs-search.json"]) {
      expect(pageShape(path), path).toBe("column");
    }
  });
});
