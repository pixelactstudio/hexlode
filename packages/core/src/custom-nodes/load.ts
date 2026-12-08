import type { PipelineRequirements } from "@hexlode/format";

import { CustomNodeError } from "#/custom-nodes/errors";
import { type InspectedModule, inspectModule } from "#/custom-nodes/module";
import type { CustomNodeSource, LoadedCustomNode } from "#/custom-nodes/types";

export interface LoadCustomNodesOptions {
  source: CustomNodeSource;
  /**
   * Checks a module and reads its manifest. Defaults to `inspectModule` on this thread; a browser
   * host passes one that runs in a worker it can stop.
   */
  inspect?: (bytes: Uint8Array) => Promise<InspectedModule>;
}

/**
 * Loads and checks every custom node a pipeline lists. A module whose bytes do not hash to the
 * SHA-256 the pipeline names is refused, whatever the source says it is.
 */
export async function loadCustomNodes(
  requires: PipelineRequirements | undefined,
  { source, inspect = inspectModule }: LoadCustomNodesOptions,
): Promise<LoadedCustomNode[]> {
  const loaded: LoadedCustomNode[] = [];
  for (const requirement of requires?.customNodes ?? []) {
    const bytes = await source.load(requirement);
    const { sha256, manifest } = await inspect(bytes);
    if (sha256 !== requirement.sha256) {
      throw new CustomNodeError("hash_mismatch", `The module for ${requirement.id} does not match its SHA-256.`);
    }
    loaded.push({ sha256, manifest, bytes });
  }
  return loaded;
}
