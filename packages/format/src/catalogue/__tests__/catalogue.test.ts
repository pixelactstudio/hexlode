import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_NODES, customNodeEntry, isCustomNodeType, NODE_CATALOGUE } from "../index.ts";
import { ALL_IMAGE_TYPES, typesOf } from "../../item-types.ts";

const SHA = "0123456789abcdef".repeat(4);

describe("node catalogue", () => {
  it("finds every built-in node by its type", () => {
    for (const entry of BUILT_IN_NODES) expect(NODE_CATALOGUE.get(entry.type)).toBe(entry);
    expect(NODE_CATALOGUE.list().map((entry) => entry.type)).toEqual(BUILT_IN_NODES.map((entry) => entry.type));
  });

  it("knows nothing of a type that is neither built in nor custom", () => {
    expect(NODE_CATALOGUE.get("teleport")).toBeUndefined();
  });

  it("gives every built-in node a label, a description and at least one output", () => {
    for (const entry of BUILT_IN_NODES) {
      expect(entry.label.length, entry.type).toBeGreaterThan(0);
      expect(entry.description.length, entry.type).toBeGreaterThan(0);
      expect(entry.ports(entry.defaults).length, entry.type).toBeGreaterThan(0);
    }
  });

  it("takes custom:<64 lowercase hex> as a custom node type, and nothing else", () => {
    expect(isCustomNodeType(`custom:${SHA}`)).toBe(true);
    for (const type of [
      `custom:${SHA.toUpperCase()}`,
      `custom:${SHA}0`,
      `custom:${SHA.slice(1)}`,
      `x-custom:${SHA}`,
      "custom:",
    ]) {
      expect(isCustomNodeType(type), type).toBe(false);
    }
  });

  it("treats a custom node as one image in and the same image type out", () => {
    const entry = NODE_CATALOGUE.get(`custom:${SHA}`);
    expect(entry).toBe(customNodeEntry);
    expect(entry?.parseSettings({ radius: 2 })).toEqual({ radius: 2 });
    expect(() => entry?.parseSettings("radius")).toThrow();
    expect(entry?.ports({}).map((port) => port.id)).toEqual(["out"]);
    expect(entry?.accepts({})).toEqual(ALL_IMAGE_TYPES);
    const png = typesOf("image", ["png"]);
    expect(entry?.produces({}, png, "out")).toEqual(png);
  });
});
