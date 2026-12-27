import { describe, expect, it } from "vite-plus/test";

import { BUILT_IN_NODES } from "../catalogue/index.ts";
import { JSON_SCHEMA_BASE_URL } from "../constants.ts";
import { nodeSettingsJsonSchemas, pipelineJsonSchema } from "../json-schema.ts";

describe("JSON Schema", () => {
  it("describes the pipeline file, with tool optional", () => {
    const schema = pipelineJsonSchema();
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$id).toBe(`${JSON_SCHEMA_BASE_URL}/pipeline.schema.json`);
    expect(schema.type).toBe("object");
    expect(Object.keys(schema.properties ?? {}).toSorted()).toEqual(
      ["$schema", "format", "name", "pipeline", "tool", "version"].toSorted(),
    );
    expect([...(schema.required ?? [])].toSorted()).toEqual(["format", "name", "pipeline", "version"]);
  });

  it("ties each node's settings to its type, and closes them so an editor marks a typo", () => {
    const schema = pipelineJsonSchema();
    const nodes = JSON.parse(JSON.stringify(schema.properties?.pipeline)).properties.nodes.items;
    expect(nodes.properties.type.enum).toEqual(BUILT_IN_NODES.map((entry) => entry.type));
    expect(nodes.allOf).toContainEqual({
      if: { properties: { type: { const: "resize" } } },
      // oxlint-disable-next-line unicorn/no-thenable -- A JSON Schema keyword.
      then: { properties: { settings: { $ref: "#/$defs/resize" } } },
    });
    expect(Object.keys(schema.$defs)).toEqual(BUILT_IN_NODES.map((entry) => entry.type));
    for (const [type, settings] of Object.entries(schema.$defs)) {
      expect(settings, type).toMatchObject({ type: "object", additionalProperties: false });
    }
    // Settings within settings are closed too.
    expect(schema.$defs.convert?.properties?.webp).toMatchObject({ additionalProperties: false });
  });

  it("carries the limits of the format", () => {
    const text = JSON.stringify(pipelineJsonSchema());
    expect(text).toContain('"maxItems":500');
    expect(text).toContain('"maxItems":24');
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
