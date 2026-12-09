import { z } from "zod";

import {
  MAX_CONNECTION_ID_LENGTH,
  MAX_CUSTOM_NODE_ID_LENGTH,
  MAX_CUSTOM_NODES,
  MAX_NODE_ID_LENGTH,
  MAX_NODE_TYPE_LENGTH,
  MAX_PIN_LABEL_LENGTH,
  MAX_PINNED_SETTINGS,
  MAX_PIPELINE_CONNECTIONS,
  MAX_PIPELINE_NAME_LENGTH,
  MAX_PIPELINE_NODES,
  MAX_SETTING_KEY_LENGTH,
  MAX_TOOL_DESCRIPTION_LENGTH,
  MAX_TOOL_TITLE_LENGTH,
  SHA256_HEX,
} from "./constants.ts";

export const pipelineNodeSchema = z.object({
  id: z.string().min(1).max(MAX_NODE_ID_LENGTH),
  type: z.string().min(1).max(MAX_NODE_TYPE_LENGTH),
  settings: z.record(z.string(), z.unknown()),
  position: z.object({ x: z.number(), y: z.number() }),
});

export const connectionSchema = z.object({
  id: z.string().min(1).max(MAX_CONNECTION_ID_LENGTH),
  source: z.string().min(1).max(MAX_NODE_ID_LENGTH),
  sourcePort: z.string().min(1).max(MAX_NODE_ID_LENGTH),
  target: z.string().min(1).max(MAX_NODE_ID_LENGTH),
});

export const pipelineSchema = z.object({
  nodes: z.array(pipelineNodeSchema).max(MAX_PIPELINE_NODES),
  connections: z.array(connectionSchema).max(MAX_PIPELINE_CONNECTIONS),
});

export const pinnedSettingSchema = z.object({
  node: z.string().min(1).max(MAX_NODE_ID_LENGTH),
  setting: z.string().min(1).max(MAX_SETTING_KEY_LENGTH),
  label: z.string().min(1).max(MAX_PIN_LABEL_LENGTH).optional(),
});

/** The shape of `tool`. Whether each pin names a node and setting that exist is checked separately. */
export const toolSchema = z.object({
  title: z.string().min(1).max(MAX_TOOL_TITLE_LENGTH),
  description: z.string().max(MAX_TOOL_DESCRIPTION_LENGTH).optional(),
  pinned: z.array(pinnedSettingSchema).max(MAX_PINNED_SETTINGS),
});

export const customNodeRequirementSchema = z.object({
  /** Printable ASCII without spaces, such as a Hub name. */
  id: z
    .string()
    .min(1)
    .max(MAX_CUSTOM_NODE_ID_LENGTH)
    .regex(/^[\x21-\x7e]+$/),
  sha256: z.string().regex(SHA256_HEX),
});

export const requiresSchema = z.object({
  customNodes: z
    .array(customNodeRequirementSchema)
    .max(MAX_CUSTOM_NODES)
    .refine((nodes) => new Set(nodes.map((node) => node.sha256)).size === nodes.length, {
      message: "Each custom node is listed once.",
    }),
});

/** A pipeline file of the current version, before its nodes are checked against a catalogue. */
export const pipelineFileSchema = z.object({
  format: z.string(),
  version: z.number().int(),
  name: z.string().max(MAX_PIPELINE_NAME_LENGTH),
  pipeline: pipelineSchema,
  tool: toolSchema.optional(),
  requires: requiresSchema.optional(),
});

export type PipelineFileContents = z.infer<typeof pipelineFileSchema>;
