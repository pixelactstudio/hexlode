/**
 * Writes the JSON Schema of the pipeline file to `schema/pipeline.schema.json` and each node's
 * settings to `schema/nodes/<type>.schema.json`. The build runs it first, so the published package
 * carries the schemas.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { nodeSettingsJsonSchemas, pipelineJsonSchema } from "../src/json-schema.ts";

const root = join(import.meta.dirname, "..", "schema");
const text = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

await rm(root, { recursive: true, force: true });
await mkdir(join(root, "nodes"), { recursive: true });
await writeFile(join(root, "pipeline.schema.json"), text(pipelineJsonSchema()));
for (const { type, schema } of nodeSettingsJsonSchemas()) {
  await writeFile(join(root, "nodes", `${type}.schema.json`), text(schema));
}
console.log(`Wrote the pipeline schema and ${nodeSettingsJsonSchemas().length} node schemas to ${root}.`);
