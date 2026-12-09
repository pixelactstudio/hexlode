import { HoverCard } from "@astryxdesign/core/HoverCard";
import { Item } from "@astryxdesign/core/Item";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

import type { HubNode } from "@hexlode/api-contract/client";

import { IconTile } from "#/features/app-shell/icon-tile";
import { toApiError } from "#/features/api/errors";
import { useHubNodes } from "#/features/custom-nodes/queries";
import { requirementId, shortHash } from "#/features/custom-nodes/registry";
import { CUSTOM_NODE_ICON } from "#/features/studio/node-ui";
import type { CustomNodeChoice } from "#/features/studio/studio-store";

/** What a custom node does and which module it is, shown when the pointer rests on it. */
function HubNodeDetails({ node }: { node: HubNode }) {
  return (
    <VStack gap={1} maxWidth={260}>
      <Text type="label" weight="semibold">
        {`${node.name} ${node.version}`}
      </Text>
      {node.description ? <Text type="supporting">{node.description}</Text> : null}
      <Text type="supporting">{`By ${node.owner.name} · ${shortHash(node.sha256)}`}</Text>
    </VStack>
  );
}

/**
 * Custom nodes from the Hub, newest first, found with the library's search. The Hub is asked only
 * while this group shows; clicking a node adds it and lists its module in the pipeline.
 */
export function CustomNodeGroup({
  search,
  onAdd,
}: {
  search: string;
  onAdd: (choice: CustomNodeChoice, method: "click" | "search") => void;
}) {
  const nodes = useHubNodes(search, true);
  const items = nodes.data?.items ?? [];
  return (
    <VStack gap={0.5}>
      <span className="block px-1 pt-1 pb-0.5">
        <Text type="supporting">Custom</Text>
      </span>
      {nodes.isPending ? (
        <VStack gap={2} paddingBlock={1} paddingInline={1}>
          <Skeleton width="70%" height={14} />
          <Skeleton width="55%" height={14} index={1} />
        </VStack>
      ) : nodes.isError ? (
        <span className="block px-1">
          <Text type="supporting">{`Custom nodes could not be loaded. ${toApiError(nodes.error).message}`}</Text>
        </span>
      ) : items.length === 0 ? (
        <span className="block px-1">
          <Text type="supporting">{search.trim() ? "No custom node matches." : "No custom nodes on the Hub yet."}</Text>
        </span>
      ) : (
        items.map((node) => (
          <HoverCard
            key={node.sha256}
            content={<HubNodeDetails node={node} />}
            placement="end"
            alignment="start"
            delay={400}
            hasHoverIndication={false}
            label={node.name}
          >
            <Item
              label={node.name}
              description={node.description || undefined}
              descriptionLines={1}
              density="compact"
              startContent={<IconTile icon={CUSTOM_NODE_ICON} tone="gray" size="sm" />}
              endContent={
                <Text type="supporting" hasTabularNumbers maxLines={1}>
                  {node.version}
                </Text>
              }
              onClick={() =>
                onAdd(
                  { id: requirementId(node.name, node.version), sha256: node.sha256, manifest: node.manifest },
                  search.trim() ? "search" : "click",
                )
              }
            />
          </HoverCard>
        ))
      )}
    </VStack>
  );
}
