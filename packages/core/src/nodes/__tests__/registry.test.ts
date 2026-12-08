import { BUILT_IN_NODES, NODE_CATALOGUE } from "@hexlode/format";
import { describe, expect, it } from "vite-plus/test";

import { PRODUCT_NODES, productRegistry } from "#/nodes/registry";

describe("node registry", () => {
  it("runs every node of the format catalogue, in catalogue order", () => {
    expect(PRODUCT_NODES.map((node) => node.type)).toEqual(BUILT_IN_NODES.map((entry) => entry.type));
  });

  it("takes each node as the catalogue describes it", () => {
    for (const entry of BUILT_IN_NODES) {
      const node = productRegistry.get(entry.type);
      expect(node, entry.type).toBeDefined();
      expect(node?.schema, entry.type).toBe(entry.schema);
      expect(node?.defaults, entry.type).toEqual(entry.defaults);
      expect(node?.mode, entry.type).toBe(entry.mode);
      expect(node?.hasInput, entry.type).toBe(entry.hasInput);
      expect(node?.cacheable, entry.type).toBe(entry.cacheable);
      expect(node?.version, entry.type).toBeGreaterThanOrEqual(1);
    }
  });

  it("has no custom nodes yet, so a file that uses one is refused", () => {
    expect(NODE_CATALOGUE.get(`custom:${"a".repeat(64)}`)).toBeDefined();
    expect(productRegistry.get(`custom:${"a".repeat(64)}`)).toBeUndefined();
  });
});
