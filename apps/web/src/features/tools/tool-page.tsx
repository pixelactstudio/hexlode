import { VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import type { ReactNode } from "react";

import { PageColumn } from "#/features/app-shell/page-column";
import { EngineGate } from "#/features/runs/engine-unavailable";

/**
 * The frame every tool page shares, whether a quick tool, a built-in tool or a saved pipeline: the
 * name and one line, any actions beside them, then the tool.
 */
export function ToolPageFrame({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description: ReactNode;
  /** Small buttons beside the description, such as Open in the Studio. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PageColumn gap={8} paddingBlock={10}>
      <VStack gap={2}>
        <Heading level={1}>{title}</Heading>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {typeof description === "string" ? (
            <Text type="body" color="secondary">
              {description}
            </Text>
          ) : (
            description
          )}
          {actions}
        </span>
      </VStack>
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
