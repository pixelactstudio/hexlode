import { describe, expect, it } from "vite-plus/test";

import { pageShape } from "#/features/app-shell/pages";

describe("pageShape", () => {
  it("knows the Studio, with or without a trailing slash", () => {
    expect(pageShape("/studio")).toBe("studio");
    expect(pageShape("/studio/")).toBe("studio");
  });

  it("knows every kind of tool page", () => {
    for (const path of ["/convert", "/strip-metadata/", "/tools/jpg-to-pdf", "/tools/shared"]) {
      expect(pageShape(path), path).toBe("tool");
    }
  });

  it("takes everything else for a page", () => {
    for (const path of ["/", "/docs", "/docs/sdk/styling", "/guides", "/privacy", "/studio-notes"]) {
      expect(pageShape(path), path).toBe("page");
    }
  });
});
