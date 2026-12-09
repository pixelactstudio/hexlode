/**
 * JSON Schema for the pipeline file and for each node's settings, for engines and editors that do
 * not read zod. The input side of each schema: what a file may hold, with every default optional.
 */
import { z } from "zod";

import { BUILT_IN_NODES } from "./catalogue/index.ts";
import { pipelineFileSchema } from "./validators.ts";

export const JSON_SCHEMA_BASE_URL = "https://hexlode.damnlabs.com/schema";

const OPTIONS = { target: "draft-2020-12", io: "input", unrepresentable: "throw" } as const;

/** The schema of a `.hexlode` file of the current version. */
export function pipelineJsonSchema() {
  return {
    ...z.toJSONSchema(pipelineFileSchema, OPTIONS),
    $id: `${JSON_SCHEMA_BASE_URL}/pipeline.schema.json`,
    title: "Hexlode pipeline file",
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
