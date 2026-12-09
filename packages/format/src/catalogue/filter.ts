import { z } from "zod";

import { defineEntry } from "./define.ts";
import { ALL_IMAGE_TYPES, FORMAT_LABELS, IMAGE_FORMATS, intersect, typesOf } from "../item-types.ts";
import type { ItemType, ItemTypeSet, Port } from "../types.ts";

const id = z.string().min(1).max(40);
const compare = z.enum(["less", "more"]);

export const filterRuleSchema = z.discriminatedUnion("field", [
  z.object({
    id,
    field: z.literal("format"),
    operator: z.enum(["is", "isNot"]).default("is"),
    formats: z.array(z.enum(IMAGE_FORMATS)).min(1).default(["png"]),
  }),
  z.object({
    id,
    field: z.literal("fileSize"),
    operator: compare.default("more"),
    kilobytes: z.number().min(0).default(500),
  }),
  z.object({
    id,
    field: z.enum(["width", "height", "longestEdge"]),
    operator: compare.default("more"),
    pixels: z.number().int().min(0).default(2000),
  }),
  z.object({
    id,
    field: z.literal("orientation"),
    operator: z.literal("is").default("is"),
    orientation: z.enum(["landscape", "portrait", "square"]).default("landscape"),
  }),
  z.object({
    id,
    field: z.literal("transparency"),
    operator: z.enum(["has", "hasNot"]).default("has"),
  }),
]);

export type FilterRule = z.infer<typeof filterRuleSchema>;

export const ELSE_PORT = "else";

const schema = z.object({
  rules: z
    .array(filterRuleSchema)
    .max(12)
    .default([{ id: "rule-1", field: "format", operator: "is", formats: ["png"] }]),
});

export type FilterSettings = z.infer<typeof schema>;

const FIELD_LABELS = {
  fileSize: "File size",
  width: "Width",
  height: "Height",
  longestEdge: "Longest edge",
};

export function describeRule(rule: FilterRule) {
  switch (rule.field) {
    case "format": {
      const names = rule.formats.map((format) => FORMAT_LABELS[format]).join(", ");
      return rule.operator === "is" ? names : `Not ${names}`;
    }
    case "fileSize":
      return `${FIELD_LABELS.fileSize} ${rule.operator === "less" ? "<" : ">"} ${rule.kilobytes} KB`;
    case "width":
    case "height":
    case "longestEdge":
      return `${FIELD_LABELS[rule.field]} ${rule.operator === "less" ? "<" : ">"} ${rule.pixels} px`;
    case "orientation":
      return rule.orientation.charAt(0).toUpperCase() + rule.orientation.slice(1);
    case "transparency":
      return rule.operator === "has" ? "Has transparency" : "No transparency";
  }
}

/** Item types a rule matches whatever the pixels are. Empty when matching depends on content. */
function alwaysMatched(rule: FilterRule, available: ItemTypeSet): ItemTypeSet {
  if (rule.field !== "format") return new Set();
  const formats = typesOf("image", rule.formats);
  if (rule.operator === "is") return intersect(available, formats);
  return new Set([...available].filter((type) => !formats.has(type)));
}

function withoutTypes(set: ItemTypeSet, removed: ItemTypeSet) {
  return new Set<ItemType>([...set].filter((type) => !removed.has(type)));
}

export const filterEntry = defineEntry({
  type: "filter",
  label: "Filter",
  category: "input",
  description:
    "Routes items by rules on format, file size, dimensions, orientation or transparency. Each rule has its own output, plus an output for everything else.",
  schema,
  ports: (settings): Port[] => [
    ...settings.rules.map((rule) => ({ id: rule.id, label: describeRule(rule) })),
    { id: ELSE_PORT, label: "Everything else" },
  ],
  accepts: () => ALL_IMAGE_TYPES,
  produces: (settings, input, port) => {
    let available = input;
    for (const rule of settings.rules) {
      const always = alwaysMatched(rule, available);
      if (rule.id === port) {
        if (rule.field === "format") return always;
        return available;
      }
      available = withoutTypes(available, always);
    }
    return available;
  },
});
