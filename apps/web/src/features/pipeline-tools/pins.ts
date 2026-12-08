/**
 * Pinned settings: which settings of a pipeline its tool lets people change, the field each one
 * shows as, and the pipeline a run uses once a visitor changes them. Plain TypeScript.
 */
import { z } from "zod";

import {
  type AnyNodeCatalogueEntry,
  HEX_COLOUR,
  isCustomNodeType,
  MAX_PIN_LABEL_LENGTH,
  MAX_PINNED_SETTINGS,
  MAX_TOOL_DESCRIPTION_LENGTH,
  MAX_TOOL_TITLE_LENGTH,
  type NamedPipeline,
  type NodeCatalogue,
  type PinnedSetting,
  type Pipeline,
  type PipelineNode,
  type PipelineTool,
} from "@hexlode/format";

import { OPTION_LABELS, SETTING_LABELS } from "#/features/pipeline-tools/constants";

interface FieldBase {
  key: string;
  label: string;
}

/** One value a tool page lets people change, and the control it shows as. */
export type SettingField =
  | (FieldBase & { kind: "number"; min?: number; max?: number; integer: boolean })
  | (FieldBase & { kind: "boolean" })
  | (FieldBase & { kind: "choice"; options: { value: string; label: string }[] })
  | (FieldBase & { kind: "colour" })
  | (FieldBase & { kind: "text"; maxLength?: number });

/** A pinned setting's field: one value, or a group of values such as Convert's JPEG options. */
export type PinField = SettingField | (FieldBase & { kind: "group"; fields: SettingField[] });

/** A pinned setting as a tool page shows it: the pin, its field, its label and its value. */
export interface ToolField {
  pin: PinnedSetting;
  field: PinField;
  label: string;
  value: unknown;
}

/** `longestEdge` as "Longest edge". */
export function settingLabel(key: string) {
  const known = SETTING_LABELS[key];
  if (known) return known;
  const words = key
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/[-_]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? `${words[0]?.toUpperCase()}${words.slice(1)}` : key;
}

function optionLabel(value: string) {
  return OPTION_LABELS[value] ?? settingLabel(value);
}

/** The schema inside defaults, optionals and transforms. */
function unwrap(schema: unknown): unknown {
  let current = schema;
  for (let depth = 0; depth < 8; depth += 1) {
    if (
      current instanceof z.ZodDefault ||
      current instanceof z.ZodPrefault ||
      current instanceof z.ZodOptional ||
      current instanceof z.ZodNullable
    ) {
      current = current.unwrap();
    } else if (current instanceof z.ZodPipe) {
      current = current.in;
    } else {
      return current;
    }
  }
  return current;
}

/** A bound only when the schema sets one; zod reports the safe integer range for `.int()`. */
function bound(value: number | null) {
  return value === null || !Number.isFinite(value) || Math.abs(value) >= Number.MAX_SAFE_INTEGER
    ? undefined
    : value;
}

/** The field for one value, from its schema, or from the value alone when there is no schema. */
function fieldOf(key: string, schema: unknown, value: unknown): SettingField | null {
  const label = settingLabel(key);
  const inner = unwrap(schema);
  if (inner instanceof z.ZodBoolean) return { kind: "boolean", key, label };
  if (inner instanceof z.ZodNumber) {
    const min = bound(inner.minValue);
    const max = bound(inner.maxValue);
    return {
      kind: "number",
      key,
      label,
      integer: inner.isInt,
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
    };
  }
  if (inner instanceof z.ZodEnum) {
    const options = inner.options
      .filter((option): option is string => typeof option === "string")
      .map((option) => ({ value: option, label: optionLabel(option) }));
    return options.length > 0 ? { kind: "choice", key, label, options } : null;
  }
  if (inner instanceof z.ZodString) {
    if (typeof value === "string" && HEX_COLOUR.test(value)) return { kind: "colour", key, label };
    const maxLength = bound(inner.maxLength);
    return { kind: "text", key, label, ...(maxLength === undefined ? {} : { maxLength }) };
  }
  if (inner !== undefined) return null;
  // A custom node's settings have no schema here, so their values say what they are.
  if (typeof value === "boolean") return { kind: "boolean", key, label };
  if (typeof value === "number") return { kind: "number", key, label, integer: Number.isInteger(value) };
  if (typeof value === "string") {
    return HEX_COLOUR.test(value) ? { kind: "colour", key, label } : { kind: "text", key, label };
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The settings of a node with every default filled in, or as stored when they cannot be read. */
export function settingsOf(entry: AnyNodeCatalogueEntry | undefined, node: PipelineNode) {
  if (!entry) return node.settings;
  try {
    return entry.parseSettings(node.settings);
  } catch {
    return { ...entry.defaults, ...node.settings };
  }
}

/** The keys a node's settings have: a built-in node's defaults, a custom node's stored settings. */
function settingKeys(entry: AnyNodeCatalogueEntry | undefined, node: PipelineNode) {
  if (isCustomNodeType(node.type) || !entry) return Object.keys(node.settings);
  return Object.keys(entry.defaults);
}

/**
 * The field a setting of a node shows as on a tool page, or null when it cannot be pinned: lists
 * such as Filter rules and files such as a watermark logo need the Studio's own forms.
 */
export function pinField(catalogue: NodeCatalogue, node: PipelineNode, key: string): PinField | null {
  const entry = catalogue.get(node.type);
  if (!settingKeys(entry, node).includes(key)) return null;
  const value = settingsOf(entry, node)[key];
  const shape = entry && entry.schema instanceof z.ZodObject ? entry.schema.shape : undefined;
  const schema: unknown = shape?.[key];
  const inner = unwrap(schema);
  if (inner instanceof z.ZodObject) {
    const nested = isRecord(value) ? value : {};
    const fields = Object.entries(inner.shape).flatMap(([childKey, child]) => {
      const field = fieldOf(childKey, child, nested[childKey]);
      return field ? [field] : [];
    });
    return fields.length > 0 ? { kind: "group", key, label: settingLabel(key), fields } : null;
  }
  return fieldOf(key, schema, value);
}

/** Every setting of a node that can be pinned, in the node's order. */
export function pinnableSettings(catalogue: NodeCatalogue, node: PipelineNode): PinField[] {
  return settingKeys(catalogue.get(node.type), node).flatMap((key) => {
    const field = pinField(catalogue, node, key);
    return field ? [field] : [];
  });
}

const samePin = (pin: PinnedSetting, node: string, setting: string) =>
  pin.node === node && pin.setting === setting;

export function findPin(tool: PipelineTool | undefined, node: string, setting: string) {
  return tool?.pinned.find((pin) => samePin(pin, node, setting));
}

/** A tool title from a pipeline name, for a tool made by its first pin. */
export function titleFrom(name: string) {
  return name.trim().slice(0, MAX_TOOL_TITLE_LENGTH).trim() || "Untitled tool";
}

/**
 * The tool with a setting pinned, or unpinned when it was. A tool is made, titled after the
 * pipeline, when there is none. Pins past the limit are refused: the tool comes back unchanged.
 */
export function togglePin(
  tool: PipelineTool | undefined,
  node: string,
  setting: string,
  pipelineName: string,
): PipelineTool {
  const current = tool ?? { title: titleFrom(pipelineName), pinned: [] };
  if (findPin(current, node, setting)) {
    return { ...current, pinned: current.pinned.filter((pin) => !samePin(pin, node, setting)) };
  }
  if (current.pinned.length >= MAX_PINNED_SETTINGS) return current;
  return { ...current, pinned: [...current.pinned, { node, setting }] };
}

/** The tool with a pin's label set, or cleared when `label` is blank. */
export function labelPin(tool: PipelineTool, node: string, setting: string, label: string): PipelineTool {
  const trimmed = label.trim().slice(0, MAX_PIN_LABEL_LENGTH);
  return {
    ...tool,
    pinned: tool.pinned.map((pin) => {
      if (!samePin(pin, node, setting)) return pin;
      return { node: pin.node, setting: pin.setting, ...(trimmed ? { label: trimmed } : {}) };
    }),
  };
}

/** The tool with a new title or description. A blank title keeps the old one; a blank description is dropped. */
export function describeTool(
  tool: PipelineTool | undefined,
  changes: { title?: string; description?: string },
  pipelineName: string,
): PipelineTool {
  const current = tool ?? { title: titleFrom(pipelineName), pinned: [] };
  const title = changes.title?.slice(0, MAX_TOOL_TITLE_LENGTH);
  const description =
    changes.description === undefined
      ? current.description
      : changes.description.slice(0, MAX_TOOL_DESCRIPTION_LENGTH);
  return {
    title: title?.trim() ? title : current.title,
    ...(description?.trim() ? { description } : {}),
    pinned: current.pinned,
  };
}

/**
 * The tool without pins of nodes or settings the pipeline no longer has. Returns the same tool
 * when every pin still holds, so callers can tell nothing changed.
 */
export function prunePins(tool: PipelineTool | undefined, pipeline: Pipeline, catalogue: NodeCatalogue) {
  if (!tool) return tool;
  const nodes = new Map(pipeline.nodes.map((node) => [node.id, node]));
  const pinned = tool.pinned.filter((pin) => {
    const node = nodes.get(pin.node);
    return node !== undefined && settingKeys(catalogue.get(node.type), node).includes(pin.setting);
  });
  return pinned.length === tool.pinned.length ? tool : { ...tool, pinned };
}

/** The pinned settings a tool page shows, in the tool's order, with their labels and values. */
export function toolFields(named: NamedPipeline, catalogue: NodeCatalogue): ToolField[] {
  if (!named.tool) return [];
  const nodes = new Map(named.pipeline.nodes.map((node) => [node.id, node]));
  return named.tool.pinned.flatMap((pin) => {
    const node = nodes.get(pin.node);
    if (!node) return [];
    const field = pinField(catalogue, node, pin.setting);
    if (!field) return [];
    const value = settingsOf(catalogue.get(node.type), node)[pin.setting];
    return [{ pin, field, label: pin.label ?? field.label, value }];
  });
}

/**
 * The pipeline with one pinned setting changed: `child` names a value inside a group. A value the
 * node refuses leaves the pipeline as it was.
 */
export function withPinnedValue(
  pipeline: Pipeline,
  catalogue: NodeCatalogue,
  pin: PinnedSetting,
  value: unknown,
  child?: string,
): Pipeline {
  let changed = false;
  const nodes = pipeline.nodes.map((node) => {
    if (node.id !== pin.node) return node;
    const entry = catalogue.get(node.type);
    const current = settingsOf(entry, node)[pin.setting];
    const next =
      child === undefined ? value : { ...(isRecord(current) ? current : {}), [child]: value };
    const settings = { ...node.settings, [pin.setting]: next };
    if (entry) {
      try {
        entry.parseSettings(settings);
      } catch {
        return node;
      }
    }
    changed = true;
    return { ...node, settings };
  });
  return changed ? { ...pipeline, nodes } : pipeline;
}
