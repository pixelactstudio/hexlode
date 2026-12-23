import { describe, expect, it } from "vite-plus/test";

import { isStudioPath } from "#/features/app-shell/pages";

describe("isStudioPath", () => {
  it("knows the Studio, with or without a trailing slash", () => {
    expect(isStudioPath("/studio")).toBe(true);
    expect(isStudioPath("/studio/")).toBe(true);
  });

  it("takes no other page for the Studio", () => {
    for (const path of ["/", "/privacy", "/convert", "/tools/studio", "/studio-notes"]) {
      expect(isStudioPath(path), path).toBe(false);
    }
  });
});
