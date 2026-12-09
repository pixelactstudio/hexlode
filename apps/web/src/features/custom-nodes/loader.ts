/**
 * Loads the custom nodes a pipeline uses before anything runs it: each module from the source,
 * checked in a worker that can be stopped, refused unless it hashes to the SHA-256 the pipeline
 * lists, and kept in memory for the next run. Failures name the node, so a run that cannot start
 * says which module is missing and why.
 */
import {
  type CustomNodeSource,
  type InspectedModule,
  type LoadedCustomNode,
  loadCustomNodes,
} from "@hexlode/core/custom-nodes";
import type { CustomNodeRequirement, Pipeline, PipelineRequirements } from "@hexlode/format";

import { MAX_LOADED_MODULES } from "#/features/custom-nodes/constants";
import { usedCustomNodes } from "#/features/custom-nodes/registry";

/** Why a custom node could not be loaded. `node` is the id the pipeline lists it under. */
export class CustomNodeLoadError extends Error {
  readonly node: string;

  constructor(node: string, message: string) {
    super(message);
    this.name = "CustomNodeLoadError";
    this.node = node;
  }
}

export interface CustomNodeLoader {
  /** Whether modules can be loaded at all: without an API there is nowhere to get them. */
  readonly available: boolean;
  /** Loads one module, or fails with a CustomNodeLoadError. */
  load: (requirement: CustomNodeRequirement) => Promise<LoadedCustomNode>;
  /**
   * Loads every module the pipeline's nodes use, in the order they appear, or fails with a
   * CustomNodeLoadError naming the first one that cannot be loaded. A pipeline without custom
   * nodes needs nothing and resolves to none.
   */
  forPipeline: (pipeline: Pipeline, requires: PipelineRequirements | undefined) => Promise<LoadedCustomNode[]>;
}

export interface CustomNodeLoaderOptions {
  /** Where modules come from, or null when this deployment has no API. */
  source: CustomNodeSource | null;
  /** Checks a module and reads its manifest; the browser passes one that runs in a worker. */
  inspect?: (bytes: Uint8Array) => Promise<InspectedModule>;
}

function reasonOf(reason: unknown) {
  return reason instanceof Error && reason.message ? reason.message : "It could not be read.";
}

export function createCustomNodeLoader({ source, inspect }: CustomNodeLoaderOptions): CustomNodeLoader {
  /** Loads by SHA-256, newest last. A failed load is forgotten, so the next run tries again. */
  const loads = new Map<string, Promise<LoadedCustomNode>>();

  const load = (requirement: CustomNodeRequirement): Promise<LoadedCustomNode> => {
    if (!source) {
      return Promise.reject(
        new CustomNodeLoadError(
          requirement.id,
          `This pipeline uses the custom node ${requirement.id}, which comes from the Hexlode Hub. This copy of Hexlode is not connected to one, so it cannot run here.`,
        ),
      );
    }
    const known = loads.get(requirement.sha256);
    if (known) {
      // Used again: it moves to the end, away from eviction.
      loads.delete(requirement.sha256);
      loads.set(requirement.sha256, known);
      return known;
    }
    const loading = loadCustomNodes({ customNodes: [requirement] }, { source, ...(inspect ? { inspect } : {}) }).then(
      ([loaded]) => {
        if (!loaded) throw new Error("The module was not loaded.");
        return loaded;
      },
      (reason: unknown) => {
        throw new CustomNodeLoadError(
          requirement.id,
          `The custom node ${requirement.id} could not be loaded. ${reasonOf(reason)}`,
        );
      },
    );
    loads.set(requirement.sha256, loading);
    loading.catch(() => {
      if (loads.get(requirement.sha256) === loading) loads.delete(requirement.sha256);
    });
    while (loads.size > MAX_LOADED_MODULES) {
      const oldest = loads.keys().next().value;
      if (oldest === undefined) break;
      loads.delete(oldest);
    }
    return loading;
  };

  return {
    available: source !== null,
    load,
    async forPipeline(pipeline, requires) {
      const used = usedCustomNodes(pipeline);
      if (used.length === 0) return [];
      const listed = new Map(requires?.customNodes.map((node) => [node.sha256, node]));
      const requirements = used.map((sha256) => {
        const requirement = listed.get(sha256);
        if (!requirement) {
          throw new CustomNodeLoadError(
            sha256,
            "This pipeline uses a custom node it does not list, so it cannot say where to get it.",
          );
        }
        return requirement;
      });
      const loaded: LoadedCustomNode[] = [];
      // One at a time, so the error names the first node that fails and downloads stay gentle.
      for (const requirement of requirements) loaded.push(await load(requirement));
      return loaded;
    },
  };
}
