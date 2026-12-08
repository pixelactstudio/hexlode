import { z } from "@hono/zod-openapi";

import {
  PIPELINE_COORDINATE_LIMIT,
  PIPELINE_FILE_FORMAT,
  PIPELINE_FILE_MAX_BYTES,
  PIPELINE_FILE_VERSIONS,
  PIPELINE_ID_MAX_LENGTH,
  PIPELINE_MAX_CONNECTIONS,
  PIPELINE_MAX_CUSTOM_NODES,
  PIPELINE_MAX_NODES,
  PIPELINE_MAX_SETTINGS_PER_NODE,
  PIPELINE_NAME_MAX_LENGTH,
  PIPELINE_NODE_TYPE_PATTERN,
  PIPELINE_PORT_MAX_LENGTH,
  PIPELINE_SETTING_KEY_MAX_LENGTH,
  PIPELINE_TOOL_LABEL_MAX_LENGTH,
  PIPELINE_TOOL_MAX_PINNED,
  SHA256_HEX_PATTERN,
} from "../constants";

/*
 * The boundary shape of a `.hexlode` pipeline file.
 *
 * This checks structure only: the envelope, the node and connection records, the Tool block and the
 * custom nodes the file needs, each bounded in count and size. It does not know node types, their
 * settings or their ports. The format package replaces it once it exists, and the API then validates
 * pipelines with the same parser the app and the CLI use.
 */

const idSchema = z.string().min(1).max(PIPELINE_ID_MAX_LENGTH);

const coordinateSchema = z.number().finite().min(-PIPELINE_COORDINATE_LIMIT).max(PIPELINE_COORDINATE_LIMIT);

const settingsSchema = z
  .record(z.string().min(1).max(PIPELINE_SETTING_KEY_MAX_LENGTH), z.unknown())
  .refine((settings) => Object.keys(settings).length <= PIPELINE_MAX_SETTINGS_PER_NODE, {
    message: `A node has at most ${PIPELINE_MAX_SETTINGS_PER_NODE} settings`,
  });

export const PipelineFileNodeSchema = z
  .object({
    id: idSchema,
    type: z.string().regex(PIPELINE_NODE_TYPE_PATTERN),
    settings: settingsSchema,
    position: z.object({ x: coordinateSchema, y: coordinateSchema }).strict(),
  })
  .strict();

export const PipelineFileConnectionSchema = z
  .object({
    id: idSchema,
    source: idSchema,
    sourcePort: z.string().min(1).max(PIPELINE_PORT_MAX_LENGTH),
    target: idSchema,
  })
  .strict();

export const PipelineFileToolSchema = z
  .object({
    title: z.string().trim().min(1).max(PIPELINE_TOOL_LABEL_MAX_LENGTH),
    description: z.string().max(500).optional(),
    pinned: z
      .array(
        z
          .object({
            node: idSchema,
            setting: z.string().min(1).max(PIPELINE_SETTING_KEY_MAX_LENGTH),
            label: z.string().min(1).max(PIPELINE_TOOL_LABEL_MAX_LENGTH).optional(),
          })
          .strict(),
      )
      .max(PIPELINE_TOOL_MAX_PINNED),
  })
  .strict();

export const PipelineFileRequiresSchema = z
  .object({
    customNodes: z
      .array(z.object({ id: idSchema, sha256: z.string().regex(SHA256_HEX_PATTERN) }).strict())
      .max(PIPELINE_MAX_CUSTOM_NODES),
  })
  .strict();

const PipelineFileObjectSchema = z
  .object({
    format: z.literal(PIPELINE_FILE_FORMAT),
    version: z.union([z.literal(PIPELINE_FILE_VERSIONS[0]), z.literal(PIPELINE_FILE_VERSIONS[1])]),
    name: z.string().max(PIPELINE_NAME_MAX_LENGTH),
    nodes: z.array(PipelineFileNodeSchema).max(PIPELINE_MAX_NODES),
    connections: z.array(PipelineFileConnectionSchema).max(PIPELINE_MAX_CONNECTIONS),
    tool: PipelineFileToolSchema.optional(),
    requires: PipelineFileRequiresSchema.optional(),
  })
  .strict();

function serializedByteLength(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

export const PipelineFileSchema = PipelineFileObjectSchema.superRefine((file, ctx) => {
  const nodeIds = new Set<string>();
  file.nodes.forEach((node, index) => {
    if (nodeIds.has(node.id)) {
      ctx.addIssue({ code: "custom", path: ["nodes", index, "id"], message: "Node ids must be unique" });
    }
    nodeIds.add(node.id);
  });

  const connectionIds = new Set<string>();
  file.connections.forEach((connection, index) => {
    if (connectionIds.has(connection.id)) {
      ctx.addIssue({ code: "custom", path: ["connections", index, "id"], message: "Connection ids must be unique" });
    }
    connectionIds.add(connection.id);
    for (const end of ["source", "target"] as const) {
      if (!nodeIds.has(connection[end])) {
        ctx.addIssue({ code: "custom", path: ["connections", index, end], message: "Connection end is not a node" });
      }
    }
  });

  file.tool?.pinned.forEach((pin, index) => {
    if (!nodeIds.has(pin.node)) {
      ctx.addIssue({ code: "custom", path: ["tool", "pinned", index, "node"], message: "Pinned setting is not on a node" });
    }
  });

  if (serializedByteLength(file) > PIPELINE_FILE_MAX_BYTES) {
    ctx.addIssue({ code: "custom", path: [], message: `A pipeline file is at most ${PIPELINE_FILE_MAX_BYTES} bytes` });
  }
}).openapi("PipelineFile", {
  description:
    "A `.hexlode` pipeline file. The API checks its structure and size; the app checks node types and settings.",
});

export type PipelineFile = z.infer<typeof PipelineFileSchema>;
export type PipelineFileTool = z.infer<typeof PipelineFileToolSchema>;
