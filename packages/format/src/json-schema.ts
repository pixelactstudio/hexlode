/**
 * JSON Schema for the pipeline file and for each node's settings, for engines and editors that do
 * not read zod. The input side of each schema: what a file may hold, with every default optional.
 */
import { z } from "zod";

import { BUILT_IN_NODES } from "./catalogue/index.ts";
import { JSON_SCHEMA_BASE_URL, PIPELINE_FILE_FORMAT, PIPELINE_FILE_VERSION, PIPELINE_SCHEMA_URL } from "./constants.ts";
import type { AnyNodeCatalogueEntry } from "./types.ts";
import { pipelineFileSchema, pipelineNodeSchema } from "./validators.ts";

const OPTIONS = { target: "draft-2020-12", io: "input", unrepresentable: "throw" } as const;

/**
 * A node's settings, closed to any other key. Hexlode ignores a setting it does not know, so only
 * the editor can tell someone they mistyped one.
 */
function closedSettings(entry: AnyNodeCatalogueEntry) {
  const { $schema: _, ...schema } = z.toJSONSchema(entry.schema, {
    ...OPTIONS,
    override: ({ jsonSchema }) => {
      if (jsonSchema.properties) jsonSchema.additionalProperties = false;
    },
  });
  return { ...schema, description: entry.description };
}

/** The schema of a pipeline file. It holds every node's settings, so one address checks a whole file. */
export function pipelineJsonSchema() {
  const schema = z.toJSONSchema(pipelineFileSchema, {
    ...OPTIONS,
    override: ({ zodSchema, jsonSchema }) => {
      const { properties } = jsonSchema;
      if (!properties) return;
      if (Object.is(zodSchema, pipelineFileSchema)) {
        properties.$schema = { type: "string" };
        properties.format = { const: PIPELINE_FILE_FORMAT };
        properties.version = { type: "integer", minimum: 1, maximum: PIPELINE_FILE_VERSION };
      } else if (Object.is(zodSchema, pipelineNodeSchema)) {
        properties.type = { enum: BUILT_IN_NODES.map((entry) => entry.type) };
        jsonSchema.allOf = BUILT_IN_NODES.map((entry) => ({
          if: { properties: { type: { const: entry.type } } },
          // oxlint-disable-next-line unicorn/no-thenable -- A JSON Schema keyword.
          then: { properties: { settings: { $ref: `#/$defs/${entry.type}` } } },
        }));
      }
    },
  });
  return {
    ...schema,
    $id: PIPELINE_SCHEMA_URL,
    title: "Hexlode pipeline file",
    $defs: Object.fromEntries(BUILT_IN_NODES.map((entry) => [entry.type, closedSettings(entry)])),
  };
}

/** The schema of one built-in node's settings, by node type. */
export function nodeSettingsJsonSchemas() {
  return BUILT_IN_NODES.map((entry) => ({
    type: entry.type,
    schema: {
      ...z.toJSONSchema(entry.schema, OPTIONS),
      $id: `${JSON_SCHEMA_BASE_URL}/nodes/${entry.type}.schema.json`,
      title: `${entry.label} settings`,
      description: entry.description,
    },
  }));
}
