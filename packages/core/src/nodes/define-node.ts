import type { NodeCatalogueEntry } from "@hexlode/format";
import type { NodeBehaviour, NodeDefinition } from "../engine/types.ts";

/** A node the engine can run: its catalogue entry from the format, with the engine's behaviour. */
export function defineNode<S extends Record<string, unknown>>(
  entry: NodeCatalogueEntry<S>,
  behaviour: Omit<NodeBehaviour<S>, "version"> & Partial<Pick<NodeBehaviour<S>, "version">>,
): NodeDefinition<S> {
  return { ...entry, version: 1, ...behaviour };
}
