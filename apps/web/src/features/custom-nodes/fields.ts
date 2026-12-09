/**
 * The controls a custom node's settings show as, from the JSON Schema subset its manifest uses:
 * a number with both bounds is a slider, other numbers a number field, a list of values a
 * dropdown, text a text field and true or false a switch. Plain TypeScript.
 */
import {
  type CustomNodeSetting,
  type CustomNodeSettings,
  customNodeDefaults,
  MAX_CUSTOM_NODE_TEXT_LENGTH,
  validateCustomNodeSettings,
} from "@hexlode/format";

import { settingLabel } from "#/features/pipeline-tools/pins";

interface FieldBase {
  key: string;
  label: string;
  description?: string;
}

export type CustomNodeField =
  | (FieldBase & { kind: "slider"; min: number; max: number; step: number; integer: boolean })
  | (FieldBase & { kind: "number"; min?: number; max?: number; integer: boolean })
  | (FieldBase & { kind: "choice"; options: { value: string; label: string }[]; numeric: boolean })
  | (FieldBase & { kind: "text"; maxLength: number })
  | (FieldBase & { kind: "switch" });

/** A slider moves in about a hundred steps of a round size: 0.01 across 0 to 1, 1 across 0 to 255. */
export function sliderStep(min: number, max: number, integer: boolean) {
  const range = max - min;
  if (range <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(range / 100));
  return integer ? Math.max(1, Math.round(step)) : step;
}

function fieldOf(key: string, setting: CustomNodeSetting): CustomNodeField {
  const base: FieldBase = {
    key,
    label: setting.title ?? settingLabel(key),
    ...(setting.description ? { description: setting.description } : {}),
  };
  switch (setting.type) {
    case "boolean":
      return { ...base, kind: "switch" };
    case "string":
      return setting.enum
        ? {
            ...base,
            kind: "choice",
            numeric: false,
            options: setting.enum.map((value) => ({ value, label: value })),
          }
        : { ...base, kind: "text", maxLength: MAX_CUSTOM_NODE_TEXT_LENGTH };
    case "number":
    case "integer": {
      const integer = setting.type === "integer";
      if (setting.enum) {
        return {
          ...base,
          kind: "choice",
          numeric: true,
          options: setting.enum.map((value) => ({ value: String(value), label: String(value) })),
        };
      }
      const { minimum: min, maximum: max } = setting;
      if (min !== undefined && max !== undefined) {
        return { ...base, kind: "slider", min, max, integer, step: sliderStep(min, max, integer) };
      }
      return {
        ...base,
        kind: "number",
        integer,
        ...(min === undefined ? {} : { min }),
        ...(max === undefined ? {} : { max }),
      };
    }
  }
}

/** Every setting of a custom node as a control, in the manifest's order. */
export function customNodeFields(settings: CustomNodeSettings): CustomNodeField[] {
  return Object.entries(settings.properties).map(([key, setting]) => fieldOf(key, setting));
}

/** A node's settings with the manifest's defaults filled in, or the defaults when they do not fit. */
export function customNodeValues(settings: CustomNodeSettings, stored: Record<string, unknown>) {
  const result = validateCustomNodeSettings(settings, stored);
  return result.success ? result.data : { ...customNodeDefaults(settings), ...stored };
}

/** The value a choice stands for: a number for a numeric list. */
export function choiceValue(field: Extract<CustomNodeField, { kind: "choice" }>, value: string) {
  return field.numeric ? Number(value) : value;
}
