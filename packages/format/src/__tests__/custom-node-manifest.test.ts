import { describe, expect, it } from "vite-plus/test";

import {
  customNodeDefaults,
  customNodeManifestSchema,
  type CustomNodeSettings,
  validateCustomNodeSettings,
} from "../custom-node-manifest.ts";

const SETTINGS: CustomNodeSettings = {
  type: "object",
  properties: {
    levels: { type: "integer", title: "Levels", minimum: 2, maximum: 16, default: 4 },
    amount: { type: "number", minimum: 0, maximum: 1 },
    mode: { type: "string", enum: ["luma", "rgb"], default: "rgb" },
    dither: { type: "boolean", default: false },
    label: { type: "string" },
  },
  required: ["amount"],
};

const manifest = (overrides: Record<string, unknown> = {}) => ({
  name: "Posterize",
  version: "1.0.0",
  description: "Reduces each channel to a few levels.",
  settings: SETTINGS,
  ...overrides,
});

describe("customNodeManifestSchema", () => {
  it("accepts a manifest in the allowed subset of JSON Schema and keeps it unchanged", () => {
    const parsed = customNodeManifestSchema.parse(manifest());
    expect(parsed).toEqual(manifest());
  });

  it.each([
    ["an unknown keyword on a setting", { levels: { type: "integer", pattern: "x" } }],
    ["a nested object", { nested: { type: "object", properties: {} } }],
    ["an array setting", { list: { type: "array" } }],
    ["a default outside the range", { levels: { type: "integer", minimum: 2, maximum: 16, default: 40 } }],
    ["a fractional default for an integer", { levels: { type: "integer", default: 1.5 } }],
    ["a default outside the enum", { mode: { type: "string", enum: ["a"], default: "b" } }],
    ["a minimum above the maximum", { amount: { type: "number", minimum: 2, maximum: 1 } }],
    ["an enum value outside the range", { amount: { type: "number", maximum: 1, enum: [0.5, 2] } }],
    ["a key that is not an identifier", { "two words": { type: "boolean" } }],
    ["a key that could reach the prototype", { __proto__x: { type: "boolean" } }],
  ])("refuses %s", (_label, properties) => {
    const result = customNodeManifestSchema.safeParse(manifest({ settings: { type: "object", properties } }));
    expect(result.success).toBe(false);
  });

  it("refuses unknown top-level keywords, required keys that are not described and too many settings", () => {
    expect(
      customNodeManifestSchema.safeParse(manifest({ settings: { ...SETTINGS, additionalProperties: false } })).success,
    ).toBe(false);
    expect(
      customNodeManifestSchema.safeParse(manifest({ settings: { ...SETTINGS, required: ["missing"] } })).success,
    ).toBe(false);
    const many = Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`s${index}`, { type: "boolean" }]));
    expect(
      customNodeManifestSchema.safeParse(manifest({ settings: { type: "object", properties: many } })).success,
    ).toBe(false);
  });

  it("refuses manifests without a usable name or version, or with extra fields", () => {
    expect(customNodeManifestSchema.safeParse(manifest({ name: "   " })).success).toBe(false);
    expect(customNodeManifestSchema.safeParse(manifest({ version: "one" })).success).toBe(false);
    expect(customNodeManifestSchema.safeParse(manifest({ author: "x" })).success).toBe(false);
    const withoutDescription = { name: "Posterize", version: "1.0.0", settings: SETTINGS };
    expect(customNodeManifestSchema.safeParse(withoutDescription).success).toBe(false);
  });
});

describe("validateCustomNodeSettings", () => {
  it("fills defaults and keeps the given values in manifest order", () => {
    expect(validateCustomNodeSettings(SETTINGS, { dither: true, amount: 0.25 })).toEqual({
      success: true,
      data: { levels: 4, amount: 0.25, mode: "rgb", dither: true },
    });
  });

  it("returns every default for a node without required settings", () => {
    const optional: CustomNodeSettings = { ...SETTINGS, required: [] };
    expect(validateCustomNodeSettings(optional, undefined)).toEqual({
      success: true,
      data: customNodeDefaults(optional),
    });
    expect(customNodeDefaults(optional)).toEqual({ levels: 4, mode: "rgb", dither: false });
  });

  it.each([
    ["a missing required setting", { levels: 4 }, "The setting amount is required."],
    ["an unknown key", { amount: 0, extra: 1 }, "There is no setting extra."],
    ["a number below the minimum", { amount: -0.1 }, "The setting amount must be at least 0."],
    ["a number above the maximum", { amount: 1.5 }, "The setting amount must be at most 1."],
    ["a fraction for an integer", { amount: 0, levels: 2.5 }, "The setting levels must be a whole number."],
    ["text for a number", { amount: "1" }, "The setting amount must be a number."],
    ["a value outside the enum", { amount: 0, mode: "cmyk" }, "The setting mode must be one of the listed values."],
    ["a number for a boolean", { amount: 0, dither: 1 }, "The setting dither must be true or false."],
    [
      "text that is too long",
      { amount: 0, label: "x".repeat(1001) },
      "The setting label must be at most 1000 characters.",
    ],
  ])("refuses %s", (_label, value, error) => {
    expect(validateCustomNodeSettings(SETTINGS, value)).toEqual({ success: false, error });
  });

  it("refuses settings that are not a plain object", () => {
    for (const value of [[], "x", 3, new Map()]) {
      expect(validateCustomNodeSettings(SETTINGS, value).success).toBe(false);
    }
  });
});
