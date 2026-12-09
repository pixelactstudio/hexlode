/**
 * A custom node's manifest: the name, version, description and settings its WebAssembly module
 * reports through `hexlode_manifest`. Settings are described in a small subset of JSON Schema that
 * every engine checks the same way: one flat object of numbers, integers, strings and booleans,
 * with `type`, `properties`, `required`, `enum`, `minimum`, `maximum` and `default`, plus `title`
 * and `description` for people. Anything else is refused, so no engine meets a keyword it ignores.
 */
import { z } from "zod";

import {
  CUSTOM_NODE_SETTING_KEY,
  CUSTOM_NODE_VERSION,
  MAX_CUSTOM_NODE_DESCRIPTION_LENGTH,
  MAX_CUSTOM_NODE_ENUM_VALUES,
  MAX_CUSTOM_NODE_LABEL_LENGTH,
  MAX_CUSTOM_NODE_NAME_LENGTH,
  MAX_CUSTOM_NODE_SETTINGS,
  MAX_CUSTOM_NODE_TEXT_LENGTH,
  MAX_CUSTOM_NODE_VERSION_LENGTH,
  MAX_SETTING_KEY_LENGTH,
} from "./constants.ts";

const settingKeySchema = z.string().min(1).max(MAX_SETTING_KEY_LENGTH).regex(CUSTOM_NODE_SETTING_KEY);

const annotations = {
  title: z.string().min(1).max(MAX_CUSTOM_NODE_LABEL_LENGTH).optional(),
  description: z.string().max(MAX_CUSTOM_NODE_DESCRIPTION_LENGTH).optional(),
};

const numberSettingSchema = z
  .object({
    type: z.enum(["number", "integer"]),
    ...annotations,
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    enum: z.array(z.number()).min(1).max(MAX_CUSTOM_NODE_ENUM_VALUES).optional(),
    default: z.number().optional(),
  })
  .strict();

const stringSettingSchema = z
  .object({
    type: z.literal("string"),
    ...annotations,
    enum: z.array(z.string().max(MAX_CUSTOM_NODE_TEXT_LENGTH)).min(1).max(MAX_CUSTOM_NODE_ENUM_VALUES).optional(),
    default: z.string().max(MAX_CUSTOM_NODE_TEXT_LENGTH).optional(),
  })
  .strict();

const booleanSettingSchema = z
  .object({
    type: z.literal("boolean"),
    ...annotations,
    default: z.boolean().optional(),
  })
  .strict();

/** One setting of a custom node. */
export const customNodeSettingSchema = z
  .union([numberSettingSchema, stringSettingSchema, booleanSettingSchema])
  .superRefine((setting, ctx) => {
    if (setting.type === "number" || setting.type === "integer") {
      if (setting.minimum !== undefined && setting.maximum !== undefined && setting.minimum > setting.maximum) {
        ctx.addIssue({ code: "custom", path: ["minimum"], message: "The minimum is above the maximum." });
      }
      setting.enum?.forEach((value, index) => {
        const problem = checkSetting({ ...setting, enum: undefined }, value);
        if (problem) ctx.addIssue({ code: "custom", path: ["enum", index], message: `This value ${problem}.` });
      });
    }
    if (setting.default !== undefined) {
      const problem = checkSetting(setting, setting.default);
      if (problem) ctx.addIssue({ code: "custom", path: ["default"], message: `The default ${problem}.` });
    }
  });

/** The settings of a custom node: one flat object. */
export const customNodeSettingsSchema = z
  .object({
    type: z.literal("object"),
    ...annotations,
    properties: z
      .record(settingKeySchema, customNodeSettingSchema)
      .refine((properties) => Object.keys(properties).length <= MAX_CUSTOM_NODE_SETTINGS, {
        message: `A custom node has at most ${MAX_CUSTOM_NODE_SETTINGS} settings.`,
      }),
    required: z.array(settingKeySchema).max(MAX_CUSTOM_NODE_SETTINGS).optional(),
  })
  .strict()
  .superRefine((settings, ctx) => {
    const seen = new Set<string>();
    settings.required?.forEach((key, index) => {
      if (!Object.hasOwn(settings.properties, key)) {
        ctx.addIssue({ code: "custom", path: ["required", index], message: "A required setting must be described." });
      }
      if (seen.has(key)) {
        ctx.addIssue({ code: "custom", path: ["required", index], message: "Each setting is required once." });
      }
      seen.add(key);
    });
  });

/** What a custom node's module says about itself. */
export const customNodeManifestSchema = z
  .object({
    name: z.string().min(1).max(MAX_CUSTOM_NODE_NAME_LENGTH).regex(/\S/),
    version: z.string().min(1).max(MAX_CUSTOM_NODE_VERSION_LENGTH).regex(CUSTOM_NODE_VERSION),
    description: z.string().max(MAX_CUSTOM_NODE_DESCRIPTION_LENGTH),
    settings: customNodeSettingsSchema,
  })
  .strict();

export type CustomNodeSetting = z.infer<typeof customNodeSettingSchema>;
export type CustomNodeSettings = z.infer<typeof customNodeSettingsSchema>;
export type CustomNodeManifest = z.infer<typeof customNodeManifestSchema>;

export type CustomNodeSettingsResult =
  | { success: true; data: Record<string, unknown> }
  | { success: false; error: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Why a value does not fit a setting, as the end of a sentence, or null when it fits. */
function checkSetting(setting: CustomNodeSetting, value: unknown): string | null {
  switch (setting.type) {
    case "boolean":
      return typeof value === "boolean" ? null : "must be true or false";
    case "string":
      if (typeof value !== "string") return "must be text";
      if (value.length > MAX_CUSTOM_NODE_TEXT_LENGTH) {
        return `must be at most ${MAX_CUSTOM_NODE_TEXT_LENGTH} characters`;
      }
      if (setting.enum && !setting.enum.includes(value)) return "must be one of the listed values";
      return null;
    case "number":
    case "integer":
      if (typeof value !== "number" || !Number.isFinite(value)) return "must be a number";
      if (setting.type === "integer" && !Number.isInteger(value)) return "must be a whole number";
      if (setting.minimum !== undefined && value < setting.minimum) return `must be at least ${setting.minimum}`;
      if (setting.maximum !== undefined && value > setting.maximum) return `must be at most ${setting.maximum}`;
      if (setting.enum && !setting.enum.includes(value)) return "must be one of the listed values";
      return null;
  }
}

/**
 * Checks a custom node's settings against its manifest and fills in defaults. Keys the manifest
 * does not describe are refused, and the result holds the described keys in manifest order.
 */
export function validateCustomNodeSettings(schema: CustomNodeSettings, value: unknown): CustomNodeSettingsResult {
  const input = value ?? {};
  if (!isPlainRecord(input)) return { success: false, error: "The settings must be an object." };
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(schema.properties, key)) return { success: false, error: `There is no setting ${key}.` };
  }
  const required = new Set(schema.required ?? []);
  const data: Record<string, unknown> = {};
  for (const [key, setting] of Object.entries(schema.properties)) {
    const given = Object.hasOwn(input, key) ? input[key] : undefined;
    if (given === undefined) {
      if (setting.default !== undefined) data[key] = setting.default;
      else if (required.has(key)) return { success: false, error: `The setting ${key} is required.` };
      continue;
    }
    const problem = checkSetting(setting, given);
    if (problem) return { success: false, error: `The setting ${key} ${problem}.` };
    data[key] = given;
  }
  return { success: true, data };
}

/** A custom node's settings with nothing chosen: every default the manifest gives. */
export function customNodeDefaults(schema: CustomNodeSettings): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [key, setting] of Object.entries(schema.properties)) {
    if (setting.default !== undefined) data[key] = setting.default;
  }
  return data;
}
