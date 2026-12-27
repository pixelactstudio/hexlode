import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { ArrowRight, Workflow } from "lucide-react";
import { type ComponentType, type SVGProps, useSyncExternalStore } from "react";

import { PAGE_WIDTH } from "#/features/app-shell/constants";
import { IconTile, type Tone } from "#/features/app-shell/icon-tile";
import { pipelineStore } from "#/features/pipelines/storage";
import type { SavedPipeline } from "#/features/pipelines/types";
import { groupedTools } from "#/features/tools/catalogue";

const GROUPS = groupedTools();
const NO_PIPELINES: SavedPipeline[] = [];

/** The groups and Your tools share these columns, so their cards line up. */
const COLUMNS = "grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3";

function GroupHeading({ label }: { label: string }) {
  return (
    <Text as="h2" type="label" color="secondary" className="px-1">
      {label}
    </Text>
  );
}

function ToolCard({
  name,
  summary,
  href,
  icon,
  tone,
}: {
  name: string;
  summary: string;
  href: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  tone?: Tone;
}) {
  return (
    <ClickableCard label={name} href={href} padding={3} className="short:py-1.5">
      <HStack gap={3} vAlign="center">
        <IconTile icon={icon} tone={tone} size="lg" />
        <VStack gap={0.5} className="min-w-0">
          <Text type="large" weight="semibold" maxLines={1}>
            {name}
          </Text>
          <Text type="supporting">{summary}</Text>
        </VStack>
      </HStack>
    </ClickableCard>
  );
}

/** Pipelines saved in this browser, as tools of their own. Only the browser knows them. */
function SavedTools() {
  const store = pipelineStore();
  const saved = useSyncExternalStore(store.subscribe, store.list, () => NO_PIPELINES);
  if (saved.length === 0) return null;
  return (
    <VStack gap={3}>
      <GroupHeading label="Your tools" />
      <div className={`${COLUMNS} gap-y-3`}>
        {saved.map((pipeline) => (
          <ToolCard
            key={pipeline.id}
            name={pipeline.name}
            summary="Saved from the Studio"
            href={`/tools/${pipeline.id}`}
            icon={Workflow}
          />
        ))}
      </div>
    </VStack>
  );
}

/** The way into the Studio, for the jobs one tool cannot do. */
function StudioRow() {
  return (
    <Card padding={3}>
      <HStack gap={4} vAlign="center" hAlign="between" wrap="wrap">
        <HStack gap={4} vAlign="center">
          <IconTile icon={Workflow} size="lg" />
          <VStack gap={0.5}>
            <Text type="large" weight="semibold">
              Need more than one step?
            </Text>
            <Text type="supporting">Chain tools into a pipeline and see every step on your own image.</Text>
          </VStack>
        </HStack>
        <Button
          label="Open the Studio"
          href="/studio"
          variant="primary"
          endContent={<Icon icon={ArrowRight} size="sm" />}
        />
      </HStack>
    </Card>
  );
}

/**
 * The home page: a heading, every tool in three groups, then the Studio. With the top bar and the
 * footer it fills one screen on a laptop, so nothing needs scrolling to be found.
 */
export function ToolsHome() {
  return (
    <div className="flex flex-1 flex-col items-center px-4 py-6 short:py-3 sm:px-6">
      {/* Spare height splits two to three, so on a tall screen the page sits just above the middle. */}
      <span aria-hidden="true" className="flex-2" />
      <div className="short:gap-4 flex w-full flex-col gap-6" style={{ maxWidth: PAGE_WIDTH }}>
        <VStack gap={3} hAlign="center">
          <Heading level={1} type="display-2" justify="center" textWrap="balance">
            Image tools that run in your browser
          </Heading>
          <Text type="large" weight="normal" color="secondary" justify="center" textWrap="balance">
            Convert, compress and fix whole batches of images on your device.
          </Text>
        </VStack>
        <nav aria-label="Tools" className="short:gap-4 flex flex-col gap-6">
          <div className={`${COLUMNS} gap-y-6`}>
            {GROUPS.map(({ group, entries }) => (
              <div key={group.label} className="short:gap-2 flex flex-col gap-3">
                <GroupHeading label={group.label} />
                {entries.map((entry) => (
                  <ToolCard
                    key={entry.id}
                    name={entry.name}
                    summary={entry.summary}
                    href={entry.href}
                    icon={entry.icon}
                    tone={entry.tone}
                  />
                ))}
              </div>
            ))}
          </div>
          <SavedTools />
        </nav>
        <StudioRow />
      </div>
      <span aria-hidden="true" className="flex-3" />
    </div>
  );
}
