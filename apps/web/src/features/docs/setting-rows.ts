/** A node's settings as rows of text, read from the same schema that checks pipeline files. */
import { nodeSettingsJsonSchemas } from "@hexlode/format";

interface SettingSchema {
  type?: string;
  enum?: (string | number)[];
  const?: string | number;
  anyOf?: SettingSchema[];
  oneOf?: SettingSchema[];
  items?: SettingSchema;
  properties?: Record<string, SettingSchema>;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  default?: unknown;
}

export interface SettingRow {
  /** The key in a pipeline file. A key inside another is joined with a dot: `webp.quality`. */
  name: string;
  /** What it takes, in words. */
  values: string;
  /** Its default as the file writes it. */
  fallback: string;
}

const bounded = (value: number | undefined) =>
  value === undefined || Math.abs(value) >= Number.MAX_SAFE_INTEGER ? undefined : value;

function numberValues({ minimum, exclusiveMinimum, maximum }: SettingSchema) {
  const max = bounded(maximum);
  if (exclusiveMinimum !== undefined) return `more than ${exclusiveMinimum}, up to ${max}`;
  const min = bounded(minimum);
  if (min !== undefined && max !== undefined) return `${min} to ${max}`;
  return min === undefined ? "a number" : `${min} or more`;
}

function valuesOf(schema: SettingSchema): string {
  if (schema.enum) return schema.enum.join(", ");
  if (schema.anyOf) {
    const constants = schema.anyOf.flatMap((option) => option.const ?? []);
    return constants.length > 0 ? constants.join(", ") : "set in the Studio";
  }
  switch (schema.type) {
    case "boolean":
      return "true, false";
    case "number":
    case "integer":
      return numberValues(schema);
    case "array":
      return schema.items?.oneOf ? "a list of rules" : `a list of: ${valuesOf(schema.items ?? {})}`;
    case "string":
      if (schema.pattern) return "a colour, as #rrggbb or #rrggbbaa";
      return schema.maxLength ? `text, up to ${schema.maxLength} characters` : "text";
    default:
      return "";
  }
}

function rowsOf(properties: Record<string, SettingSchema>, prefix = ""): SettingRow[] {
  return Object.entries(properties).flatMap(([key, schema]) =>
    schema.properties
      ? rowsOf(schema.properties, `${prefix}${key}.`)
      : [{ name: `${prefix}${key}`, values: valuesOf(schema), fallback: JSON.stringify(schema.default) ?? "" }],
  );
}

const SCHEMAS = new Map(nodeSettingsJsonSchemas().map(({ type, schema }) => [type, schema as SettingSchema]));

export function settingRows(type: string): SettingRow[] {
  return rowsOf(SCHEMAS.get(type)?.properties ?? {});
}
