import type { CustomNodeManifest, CustomNodeRequirement } from "@hexlode/format";

import type { RgbaImage } from "#/custom-nodes/process";

/** One call of a custom node, as the engine asks a host to run it. */
export interface CustomNodeCall {
  sha256: string;
  /** The node's settings as JSON, already checked against the module's manifest. */
  settings: string;
  image: RgbaImage;
  signal: AbortSignal;
}

/**
 * Runs custom nodes for the engine. The host decides where: a worker per call in the browser, with
 * a time limit, or a sandbox natively. The engine only knows this interface.
 */
export interface CustomNodeService {
  process: (call: CustomNodeCall) => Promise<RgbaImage>;
}

/** Where a host gets a module's bytes, such as the Hub or a local cache. */
export interface CustomNodeSource {
  load: (requirement: CustomNodeRequirement) => Promise<Uint8Array>;
}

/** A module a pipeline needs, checked, with the manifest it reported. */
export interface LoadedCustomNode {
  sha256: string;
  manifest: CustomNodeManifest;
  bytes: Uint8Array;
}
