import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_NODES, NODE_CATALOGUE } from "../index.ts";

describe("node catalogue", () => {
  it("finds every built-in node by its type", () => {
    for (const entry of BUILT_IN_NODES) expect(NODE_CATALOGUE.get(entry.type)).toBe(entry);
    expect(NODE_CATALOGUE.list().map((entry) => entry.type)).toEqual(BUILT_IN_NODES.map((entry) => entry.type));
  });

  it("knows nothing of a type that is not built in", () => {
    expect(NODE_CATALOGUE.get("teleport")).toBeUndefined();
  });

  it("gives every built-in node a label, a description and at least one output", () => {
    for (const entry of BUILT_IN_NODES) {
      expect(entry.label.length, entry.type).toBeGreaterThan(0);
      expect(entry.description.length, entry.type).toBeGreaterThan(0);
      expect(entry.ports(entry.defaults).length, entry.type).toBeGreaterThan(0);
    }
  });
});
