import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { ArrowRight, Workflow } from "lucide-react";
import { useSyncExternalStore } from "react";

import { PAGE_WIDTH } from "#/features/app-shell/constants";
import { IconTile } from "#/features/app-shell/icon-tile";
import { pipelineStore } from "#/features/pipelines/storage";
import type { SavedPipeline } from "#/features/pipelines/types";
import { groupedTools } from "#/features/tools/catalogue";
import { HomeImages } from "#/features/tools/home-images";
import type { ToolEntry } from "#/features/tools/types";

const GROUPS = groupedTools();
const NO_PIPELINES: SavedPipeline[] = [];

function GroupHeading({ label }: { label: string }) {
  return (
    <span className="block px-3 pb-1">
      <Text type="supporting" weight="semibold">
        {label}
      </Text>
    </span>
  );
}

function ToolItem({ entry }: { entry: ToolEntry }) {
  return (
    <ListItem
      label={entry.name}
      description={entry.summary}
      href={entry.href}
      startContent={<IconTile icon={entry.icon} tone={entry.tone} size="sm" />}
    />
  );
}

/** Pipelines saved in this browser, as tools of their own. Only the browser knows them. */
function SavedTools() {
  const store = pipelineStore();
  const saved = useSyncExternalStore(store.subscribe, store.list, () => NO_PIPELINES);
  if (saved.length === 0) return null;
  return (
    <List density="compact" header={<GroupHeading label="Your tools" />}>
      {saved.map((pipeline) => (
        <ListItem
          key={pipeline.id}
          label={pipeline.name}
          description="Saved from the Studio"
          href={`/tools/${pipeline.id}`}
          startContent={<IconTile icon={Workflow} size="sm" />}
        />
      ))}
    </List>
  );
}

/** The way into the Studio, for the jobs one tool cannot do. */
function StudioRow() {
  return (
    <Card padding={4}>
      <HStack gap={4} vAlign="center" hAlign="between" wrap="wrap">
        <HStack gap={3} vAlign="center">
          <IconTile icon={Workflow} />
          <VStack gap={0}>
            <Text type="label" weight="semibold">
              Need more than one step?
            </Text>
            <Text type="supporting">Chain tools into a pipeline and see every step on your own image.</Text>
          </VStack>
        </HStack>
        <Button
          label="Open the Studio"
          href="/studio"
          variant="secondary"
          endContent={<Icon icon={ArrowRight} size="sm" />}
        />
      </HStack>
    </Card>
  );
}

/**
 * The home page: images first, then what to do with them. Every tool sits in four short groups
 * under the drop area, and the Studio under those. It fits one screen on a laptop, so nothing
 * needs scrolling to be found.
 */
export function ToolsHome() {
  return (
    <span className="flex flex-1 flex-col items-center justify-center px-4 py-8 sm:px-6">
      <VStack gap={8} width="100%" maxWidth={PAGE_WIDTH}>
        <VStack gap={3} hAlign="center">
          <Heading level={1} type="display-2" justify="center" textWrap="balance">
            Image tools that run in your browser
          </Heading>
          <Text type="large" weight="normal" color="secondary" justify="center" textWrap="balance">
            Convert, compress and fix whole batches of images on your device.
          </Text>
        </VStack>
        <HomeImages />
        <nav aria-label="Tools" className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
          {GROUPS.map(({ group, entries }) => (
            <List key={group.label} density="compact" header={<GroupHeading label={group.label} />}>
              {entries.map((entry) => (
                <ToolItem key={entry.id} entry={entry} />
              ))}
            </List>
          ))}
          <SavedTools />
        </nav>
        <StudioRow />
      </VStack>
    </span>
  );
}
