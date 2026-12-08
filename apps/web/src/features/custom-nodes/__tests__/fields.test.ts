import { describe, expect, it } from "vite-plus/test";

import { customNodeSettingsSchema, MAX_CUSTOM_NODE_TEXT_LENGTH } from "@hexlode/format";
import { choiceValue, customNodeFields, customNodeValues, sliderStep } from "#/features/custom-nodes/fields";

const SETTINGS = customNodeSettingsSchema.parse({
  type: "object",
  properties: {
    strength: {
      type: "number",
      title: "Strength",
      description: "How far to go.",
      minimum: 0,
      maximum: 1,
      default: 0.5,
    },
    levels: { type: "integer", minimum: 2, maximum: 255, default: 4 },
    offset: { type: "number", minimum: -10 },
    radius: { type: "integer", enum: [1, 2, 4], default: 2 },
    mode: { type: "string", title: "Mode", enum: ["luma", "rgb"], default: "rgb" },
    caption: { type: "string", default: "" },
    keepAlpha: { type: "boolean", title: "Keep alpha", default: true },
  },
});

describe("customNodeFields", () => {
  const fields = customNodeFields(SETTINGS);
  const field = (key: string) => fields.find((candidate) => candidate.key === key);

  it("keeps the manifest’s order", () => {
    expect(fields.map((candidate) => candidate.key)).toEqual([
      "strength",
      "levels",
      "offset",
      "radius",
      "mode",
      "caption",
      "keepAlpha",
    ]);
  });

  it("shows a number with both bounds as a slider, labelled by its title with its description as help", () => {
    expect(field("strength")).toEqual({
      key: "strength",
      label: "Strength",
      description: "How far to go.",
      kind: "slider",
      min: 0,
      max: 1,
      step: 0.01,
      integer: false,
    });
  });

  it("moves an integer slider in whole steps and labels an untitled setting from its key", () => {
    expect(field("levels")).toMatchObject({ kind: "slider", integer: true, step: 1, min: 2, max: 255 });
    expect(field("levels")).not.toHaveProperty("description");
    expect(field("keepAlpha")?.label).toBe("Keep alpha");
  });

  it("shows a number missing a bound as a number field", () => {
    expect(field("offset")).toEqual({ key: "offset", label: "Offset", kind: "number", integer: false, min: -10 });
  });

  it("shows a list of values as a dropdown, numeric or not", () => {
    expect(field("radius")).toMatchObject({
      kind: "choice",
      numeric: true,
      options: [
        { value: "1", label: "1" },
        { value: "2", label: "2" },
        { value: "4", label: "4" },
      ],
    });
    expect(field("mode")).toMatchObject({ kind: "choice", numeric: false, label: "Mode" });
  });

  it("shows plain text as a text field and true or false as a switch", () => {
    expect(field("caption")).toMatchObject({ kind: "text", maxLength: MAX_CUSTOM_NODE_TEXT_LENGTH });
    expect(field("keepAlpha")).toMatchObject({ kind: "switch" });
  });

  it("turns a picked choice back into the value it stands for", () => {
    const radius = field("radius");
    const mode = field("mode");
    if (radius?.kind !== "choice" || mode?.kind !== "choice") throw new Error("expected choices");
    expect(choiceValue(radius, "4")).toBe(4);
    expect(choiceValue(mode, "luma")).toBe("luma");
  });
});

describe("sliderStep", () => {
  it("moves in about a hundred round steps", () => {
    expect(sliderStep(0, 1, false)).toBe(0.01);
    expect(sliderStep(0, 100, false)).toBe(1);
    expect(sliderStep(0, 1000, true)).toBe(10);
    expect(sliderStep(0, 5, true)).toBe(1);
    expect(sliderStep(3, 3, false)).toBe(1);
  });
});

describe("customNodeValues", () => {
  it("fills the defaults in around stored values", () => {
    expect(customNodeValues(SETTINGS, { strength: 0.25 })).toMatchObject({
      strength: 0.25,
      levels: 4,
      mode: "rgb",
      keepAlpha: true,
    });
  });
});
