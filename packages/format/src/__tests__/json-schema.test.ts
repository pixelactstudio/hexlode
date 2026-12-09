import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_NODES } from "../catalogue/index.ts";
import { JSON_SCHEMA_BASE_URL, nodeSettingsJsonSchemas, pipelineJsonSchema } from "../json-schema.ts";

describe("JSON Schema", () => {
  it("describes the pipeline file, with tool and requires optional", () => {
    const schema = pipelineJsonSchema();
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$id).toBe(`${JSON_SCHEMA_BASE_URL}/pipeline.schema.json`);
    expect(schema.type).toBe("object");
    expect(Object.keys(schema.properties ?? {}).toSorted()).toEqual(
      ["format", "name", "pipeline", "requires", "tool", "version"].toSorted(),
    );
    expect([...(schema.required ?? [])].toSorted()).toEqual(["format", "name", "pipeline", "version"]);
  });

  it("carries the limits of the format", () => {
    const text = JSON.stringify(pipelineJsonSchema());
    expect(text).toContain('"maxItems":500');
    expect(text).toContain('"maxItems":24');
    expect(text).toContain('"pattern":"^[0-9a-f]{64}$"');
  });

  it("has one settings schema for each built-in node, every setting optional", () => {
    const schemas = nodeSettingsJsonSchemas();
    expect(schemas.map((entry) => entry.type)).toEqual(BUILT_IN_NODES.map((entry) => entry.type));
    for (const { type, schema } of schemas) {
      expect(schema.$id).toBe(`${JSON_SCHEMA_BASE_URL}/nodes/${type}.schema.json`);
      // Every setting has a default, so a file may leave any of them out.
      expect(schema.required ?? [], type).toEqual([]);
    }
  });

  it("gives Resize its settings with their defaults and bounds", () => {
    const resize = nodeSettingsJsonSchemas().find((entry) => entry.type === "resize")?.schema;
    expect(resize?.properties?.longestEdge).toMatchObject({ type: "integer", minimum: 1, default: 1920 });
    expect(resize?.properties?.mode).toMatchObject({ enum: ["longestEdge", "width", "height", "percent", "box"] });
  });
});
