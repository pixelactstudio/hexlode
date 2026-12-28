import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_TOOLS } from "#/features/built-in-tools/tools";
import { GUIDES_INDEX } from "#/features/guides/paths";
import { QUICK_TOOL_DEFINITIONS } from "#/features/quick-tools/tools";
import { toolEntries } from "#/features/tools/catalogue";
import { TOOL_GROUPS, TOOL_GUIDES } from "#/features/tools/constants";

describe("the tools catalogue", () => {
  const entries = toolEntries();

  it("lists every quick tool and built-in tool once, at its own page", () => {
    const expected = [
      ...Object.values(QUICK_TOOL_DEFINITIONS).map((tool) => tool.path),
      ...BUILT_IN_TOOLS.map((tool) => `/tools/${tool.slug}`),
    ].toSorted();
    expect(entries.map((entry) => entry.href).toSorted()).toEqual(expected);
  });

  it("puts every tool in a group, so the home page shows them all", () => {
    const grouped = TOOL_GROUPS.flatMap((group) => group.tools);
    expect(grouped.toSorted()).toEqual(entries.map((entry) => entry.id).toSorted());
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it("keeps three short groups, so the home page fits one screen", () => {
    expect(TOOL_GROUPS).toHaveLength(3);
    for (const group of TOOL_GROUPS) expect(group.tools.length).toBeLessThanOrEqual(4);
  });

  it("sends tools only to guides that exist", () => {
    const slugs = GUIDES_INDEX.map((guide) => guide.slug);
    expect(slugs).toEqual(expect.arrayContaining(Object.values(TOOL_GUIDES)));
  });

  it("gives every tool a name and a one-line summary", () => {
    for (const entry of entries) {
      expect(entry.name.length).toBeGreaterThan(0);
      expect(entry.summary.length).toBeGreaterThan(0);
      expect(entry.summary.length).toBeLessThanOrEqual(40);
    }
  });
});
