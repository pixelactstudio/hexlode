/**
 * Custom nodes in the app's node registries. A `custom:<sha256>` type means the same module
 * wherever it appears, so a registry that knows its manifest can describe it anywhere; one that
 * does not yet knows only that it is a custom node, which is enough to check a file and draw it.
 */
import type { AnyNodeDefinition, NodeRegistry } from "@hexlode/core/engine";
import { type CustomNodeDescription, withCustomNodes } from "@hexlode/core/nodes";
import {
  CUSTOM_NODE_TYPE_PREFIX,
  customNodeEntry,
  type CustomNodeRequirement,
  isCustomNodeType,
  MAX_CUSTOM_NODE_ID_LENGTH,
  type Pipeline,
  type PipelineRequirements,
} from "@hexlode/format";

import { SHORT_HASH_LENGTH } from "#/features/custom-nodes/constants";

const unloaded = new Map<string, AnyNodeDefinition>();

/**
 * A custom node whose module is not loaded yet: it takes and makes any image and has no settings
 * this app can check. Running it fails, which never happens, since runs load every module first.
 */
function unloadedCustomNode(type: string): AnyNodeDefinition {
  let definition = unloaded.get(type);
  if (!definition) {
    definition = {
      ...customNodeEntry,
      type,
      version: 1,
      run: () => Promise.reject(new Error("The module of this custom node is not loaded.")),
    };
    unloaded.set(type, definition);
  }
  return definition;
}

/**
 * The registry with these custom nodes, and every other custom node type as an unloaded one, so
 * pipelines that use custom nodes can be checked and shown before their modules arrive.
 */
export function withCustomNodeTypes(
  registry: NodeRegistry,
  described: readonly CustomNodeDescription[] = [],
): NodeRegistry {
  const known = withCustomNodes(registry, described);
  return {
    get: (type) => known.get(type) ?? (isCustomNodeType(type) ? unloadedCustomNode(type) : undefined),
    list: known.list,
  };
}

/** The SHA-256 of a custom node type, or null for a built-in node. */
export function customNodeHash(type: string): string | null {
  return isCustomNodeType(type) ? type.slice(CUSTOM_NODE_TYPE_PREFIX.length) : null;
}

/** The SHA-256 of every module the pipeline's nodes use, in the order they first appear. */
export function usedCustomNodes(pipeline: Pipeline): string[] {
  const hashes = pipeline.nodes.flatMap((node) => {
    const hash = customNodeHash(node.type);
    return hash ? [hash] : [];
  });
  return [...new Set(hashes)];
}

/** `requires` without the modules that `before` used and `after` no longer does. */
export function pruneRequirements(
  requires: PipelineRequirements | undefined,
  before: Pipeline,
  after: Pipeline,
): PipelineRequirements | undefined {
  if (!requires) return requires;
  const still = new Set(usedCustomNodes(after));
  const gone = new Set(usedCustomNodes(before).filter((hash) => !still.has(hash)));
  if (gone.size === 0) return requires;
  const customNodes = requires.customNodes.filter((node) => !gone.has(node.sha256));
  return customNodes.length > 0 ? { customNodes } : undefined;
}

/** `requires` with a module added, or the same object when it is listed already. */
export function withRequirement(
  requires: PipelineRequirements | undefined,
  requirement: CustomNodeRequirement,
): PipelineRequirements {
  const listed = requires?.customNodes ?? [];
  if (listed.some((node) => node.sha256 === requirement.sha256)) return requires ?? { customNodes: listed };
  return { customNodes: [...listed, { id: requirement.id, sha256: requirement.sha256 }] };
}

/**
 * The id a pipeline lists a Hub module under: its name and version, as printable ASCII without
 * spaces, such as `soft-glow@1.2.0`.
 */
export function requirementId(name: string, version: string) {
  const slug =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replaceAll(/\s+/g, "-")
      .replaceAll(/[^\x21-\x7e]/g, "")
      .replaceAll("@", "")
      .slice(0, MAX_CUSTOM_NODE_ID_LENGTH - version.length - 1) || "custom-node";
  return `${slug}@${version}`.slice(0, MAX_CUSTOM_NODE_ID_LENGTH);
}

/** The start of a module's SHA-256, as people see it. */
export function shortHash(sha256: string) {
  return sha256.slice(0, SHORT_HASH_LENGTH);
}
