import { VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Workflow } from "lucide-react";
import type { ReactNode } from "react";

import { IconTile } from "#/features/app-shell/icon-tile";
import { PageColumn } from "#/features/app-shell/page-column";
import { EngineGate } from "#/features/runs/engine-unavailable";
import { toolEntry } from "#/features/tools/catalogue";
import type { ToolId } from "#/features/tools/types";

/**
 * The frame every tool page shares, whether a quick tool, a built-in tool or a saved pipeline: its
 * icon, name and one line, any actions beside them, then the tool.
 */
export function ToolPageFrame({
  tool,
  title,
  description,
  actions,
  children,
}: {
  /** The tool as the tools list shows it. A pipeline of someone's own has none. */
  tool?: ToolId;
  title: string;
  description: ReactNode;
  /** Small buttons beside the description, such as Open in the Studio. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const entry = tool ? toolEntry(tool) : undefined;
  return (
    <PageColumn gap={6} paddingBlock={6}>
      <span className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:flex-nowrap">
        <span className="flex min-w-0 items-center gap-4">
          <IconTile icon={entry?.icon ?? Workflow} tone={entry?.tone} size="lg" />
          <VStack gap={0.5}>
            <Heading level={1}>{title}</Heading>
            {typeof description === "string" ? (
              <Text type="body" color="secondary">
                {description}
              </Text>
            ) : (
              description
            )}
          </VStack>
        </span>
        <span className="shrink-0">{actions}</span>
      </span>
      <EngineGate>{children}</EngineGate>
    </PageColumn>
  );
}

/**
 * Images on the left, settings and the run button on the right, both panels the same height so
 * neither leaves a gap below it; stacked on narrow screens.
 */
export function ToolColumns({ start, end }: { start: ReactNode; end: ReactNode }) {
  return (
    <span className="grid items-stretch gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      {start}
      {end}
    </span>
  );
}
