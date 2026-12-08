import { List, ListItem } from "@astryxdesign/core/List";
import { Workflow } from "lucide-react";

import { IconTile } from "#/features/app-shell/icon-tile";
import { customNodeHash, shortHash, usedCustomNodes } from "#/features/custom-nodes/registry";
import { hubCatalogue } from "#/features/hub/open-hub-pipeline";
import { useHubNodeDetails } from "#/features/hub/queries";
import type { NodeRegistry } from "@hexlode/core/engine";
import { type NamedPipeline, type Pipeline, topologicalOrder } from "@hexlode/format";
import { summariseNode } from "#/features/studio/node-summary";
import { iconOf, toneOf } from "#/features/studio/node-ui";

/** How a custom node is shown: the name and description from its manifest, when known. */
export interface CustomNodeLabel {
  name: string;
  description: string;
}

/**
 * A pipeline's nodes in the order they run, each with its settings in one line. Read only. A
 * custom node shows the label `customNodes` gives its SHA-256.
 */
export function HubSteps({
  pipeline,
  registry,
  customNodes = new Map(),
}: {
  pipeline: Pipeline;
  registry: NodeRegistry;
  customNodes?: ReadonlyMap<string, CustomNodeLabel>;
}) {
  const byId = new Map(pipeline.nodes.map((node) => [node.id, node]));
  const nodes = topologicalOrder(pipeline).flatMap((id) => byId.get(id) ?? []);
  return (
    <List hasDividers density="compact">
      {nodes.map((node) => {
        const definition = registry.get(node.type);
        const hash = customNodeHash(node.type);
        const custom = hash ? customNodes.get(hash) : undefined;
        return (
          <ListItem
            key={node.id}
            label={custom?.name ?? definition?.label ?? node.type}
            description={custom?.description || summariseNode(node.type, node.settings) || definition?.description}
            startContent={
              <IconTile icon={iconOf(node.type) ?? Workflow} tone={toneOf(definition?.category)} size="sm" />
            }
          />
        );
      })}
    </List>
  );
}

/**
 * The steps of a Hub pipeline, with each custom node named from its manifest, which the Hub
 * returns by the node's SHA-256 without the module. Until it answers, or when it cannot, a custom
 * node shows the id the pipeline lists it under.
 */
export function HubPipelineSteps({ named }: { named: NamedPipeline }) {
  const hashes = usedCustomNodes(named.pipeline);
  const details = useHubNodeDetails(hashes);
  const listed = new Map(named.requires?.customNodes.map((node) => [node.sha256, node.id]));
  const labels = new Map<string, CustomNodeLabel>(
    hashes.map((sha256) => {
      const node = details.get(sha256);
      const label = node
        ? { name: node.manifest.name, description: node.manifest.description || `Version ${node.manifest.version}` }
        : { name: listed.get(sha256) ?? "Custom node", description: `Custom node ${shortHash(sha256)}` };
      return [sha256, label];
    }),
  );
  return <HubSteps pipeline={named.pipeline} registry={hubCatalogue} customNodes={labels} />;
}
