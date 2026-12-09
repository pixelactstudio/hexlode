/**
 * Custom nodes as the engine runs them. A `custom:<sha256>` node becomes a node definition built
 * from its module's checked manifest: one image in, one image out of port `out`, settings checked
 * against the manifest. The module itself runs wherever the host's custom node service puts it.
 */
import { z } from "zod";

import {
  type CustomNodeManifest,
  customNodeDefaults,
  customNodeEntry,
  CUSTOM_NODE_TYPE_PREFIX,
  validateCustomNodeSettings,
} from "@hexlode/format";

import { CUSTOM_NODE_MS_PER_MEGAPIXEL } from "../custom-nodes/constants.ts";
import { pixelCost } from "../engine/cost.ts";
import type { AnyNodeDefinition, NodeRegistry } from "../engine/types.ts";
import { asImage, codecsOf, uprightPixelsOf, withUprightPixels } from "../images/image-item.ts";

/** What the engine needs to know about a custom node: its module's hash and manifest. */
export interface CustomNodeDescription {
  sha256: string;
  manifest: CustomNodeManifest;
}

export function customNodeType(sha256: string) {
  return `${CUSTOM_NODE_TYPE_PREFIX}${sha256}`;
}

/** The node definition of one custom node. */
export function customNodeDefinition({ sha256, manifest }: CustomNodeDescription): AnyNodeDefinition {
  const parse = (value: unknown) => {
    const result = validateCustomNodeSettings(manifest.settings, value);
    if (!result.success) throw new Error(result.error);
    return result.data;
  };
  const schema = z.record(z.string(), z.unknown()).superRefine((value, context) => {
    const result = validateCustomNodeSettings(manifest.settings, value);
    if (!result.success) context.addIssue({ code: "custom", message: result.error });
  });
  return {
    ...customNodeEntry,
    type: customNodeType(sha256),
    label: manifest.name,
    description: manifest.description || customNodeEntry.description,
    schema,
    defaults: customNodeDefaults(manifest.settings),
    // Text a custom node takes may be anything the user typed, so it never reaches analytics.
    privateSettings: Object.entries(manifest.settings.properties)
      .filter(([, setting]) => setting.type === "string")
      .map(([key]) => key),
    parseSettings: parse,
    version: 1,
    simulate: (_settings, meta) => [{ port: "out", meta: { ...meta, size: undefined } }],
    cost: (_settings, meta) => pixelCost(meta, CUSTOM_NODE_MS_PER_MEGAPIXEL),
    async run(input, settings, context) {
      if (input.mode !== "each") throw new Error(`${manifest.name} runs per item.`);
      const service = context.services.customNodes;
      if (!service) throw new Error("Custom nodes cannot run here.");
      const item = asImage(input.item);
      const pixels = await uprightPixelsOf(item, codecsOf(context));
      const result = await service.process({
        sha256,
        settings: JSON.stringify(settings),
        image: pixels,
        signal: context.signal,
      });
      return [{ port: "out", item: withUprightPixels(item, result) }];
    },
  };
}

/** A registry that also runs the given custom nodes, by their `custom:<sha256>` types. */
export function withCustomNodes(registry: NodeRegistry, nodes: readonly CustomNodeDescription[]): NodeRegistry {
  if (nodes.length === 0) return registry;
  const custom = new Map(nodes.map((node) => [customNodeType(node.sha256), customNodeDefinition(node)]));
  return {
    get: (type) => custom.get(type) ?? registry.get(type),
    list: () => [...registry.list(), ...custom.values()],
  };
}
