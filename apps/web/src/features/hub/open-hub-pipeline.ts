import type { HubPipelineFile } from "@hexlode/api-contract/client";

import { productRegistry } from "@hexlode/core/nodes";
import type { NamedPipeline } from "@hexlode/format";

import { withCustomNodeTypes } from "#/features/custom-nodes/registry";
import { fromHubPipelineFile } from "#/features/hub/hub-pipeline-file";

/**
 * What Hub pipelines are checked against: every node this app has, and any custom node, whose
 * module the Studio or a tool loads from the Hub by the SHA-256 the file lists.
 */
export const hubCatalogue = withCustomNodeTypes(productRegistry);

/**
 * A Hub pipeline as the app opens it: built-in nodes and custom nodes from the Hub, with the
 * modules it lists under `requires`. Throws the PipelineFileError an import would, such as for a
 * custom node the file does not list.
 */
export function openHubPipeline(file: HubPipelineFile): NamedPipeline {
  return fromHubPipelineFile(file, hubCatalogue);
}
