import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Download } from "lucide-react";
import { motion } from "motion/react";
import type { ReactNode } from "react";

import { describeEstimate } from "@hexlode/core/engine";
import { FileDrop } from "#/features/runs/file-drop";
import { sizeOutcome } from "#/features/runs/run-results";
import {
  downloadDelivery,
  type RunController,
  type RunControllerState,
  type Surface,
} from "#/features/runs/run-controller";
import { SourceList, SourceSummary } from "#/features/runs/source-list";
import { formatBytes, formatCount, formatDuration } from "#/lib/format";

function plural(count: number, noun: string) {
  return `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * A panel of a tool page: a header with its name, the body, and an optional footer for the
 * actions. It fills the height of its row, keeping the footer at the bottom.
 */
export function ToolPanel({
  title,
  end,
  children,
  footer,
}: {
  title: string;
  end?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card padding={0} height="100%">
      <span className="flex h-full flex-col">
        <span className="border-border block border-b">
          <HStack gap={3} vAlign="center" hAlign="between" paddingInline={5} paddingBlock={4}>
            <Heading level={2}>{title}</Heading>
            {end}
          </HStack>
        </span>
        <span className="flex flex-1 flex-col gap-5 p-5">{children}</span>
        {footer ? (
          <span className="border-border block border-t">
            <VStack gap={4} padding={5}>
              {footer}
            </VStack>
          </span>
        ) : null}
      </span>
    </Card>
  );
}

/**
 * The first panel of a tool page: the drop area, then the added images. After a run each image
 * shows its result, so there is one list to read.
 */
export function FilesSection({
  controller,
  state,
  outputNodeId,
  surface,
}: {
  controller: RunController;
  state: RunControllerState;
  outputNodeId: string;
  surface: Exclude<Surface, "studio">;
}) {
  const isEmpty = state.files.length === 0;
  return (
    <ToolPanel title="Images" end={<SourceSummary controller={controller} state={state} />}>
      <FileDrop
        onFiles={(files) => void controller.addFiles(files)}
        isDisabled={state.running}
        size={isEmpty ? "fill" : "slim"}
      />
      <SourceList controller={controller} state={state} results={{ outputNodeId, surface }} />
    </ToolPanel>
  );
}

/** What a finished run saved, as a headline with a bar for the size that is left. */
function RunOutcome({ before, after, detail }: { before: number; after: number; detail: string }) {
  const outcome = sizeOutcome(before, after);
  if (!outcome) return <Text type="supporting">{detail}</Text>;
  return (
    <VStack gap={2}>
      <HStack gap={3} vAlign="end" hAlign="between" wrap="wrap">
        <Text type="display-3" hasTabularNumbers>
          {outcome}
        </Text>
        <Text type="supporting" hasTabularNumbers>
          {`${formatBytes(before)} → ${formatBytes(after)}`}
        </Text>
      </HStack>
      {after < before ? (
        <span className="bg-muted block h-1.5 overflow-hidden rounded-full" aria-hidden="true">
          <motion.span
            className="bg-green-ring block h-full rounded-full"
            initial={{ width: "100%" }}
            animate={{ width: `${Math.max(1, (after / before) * 100)}%` }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          />
        </span>
      ) : null}
      <Text type="supporting" hasTabularNumbers>
        {detail}
      </Text>
    </VStack>
  );
}

/** Status, run button, progress and download for a pipeline with one Output node. */
export function RunSection({
  controller,
  state,
  outputNodeId,
  runLabel,
  surface,
  countRun,
  blockedReason,
}: {
  controller: RunController;
  state: RunControllerState;
  outputNodeId: string;
  runLabel: string;
  surface: Exclude<Surface, "studio">;
  /** For a saved pipeline: counts this run and returns how many times it has run. */
  countRun?: () => number | undefined;
  /** What still has to be set before the pipeline can run, shown in place of the status. */
  blockedReason?: string | null;
}) {
  const { stats, sources, running } = state;
  const delivery = stats.deliveries[outputNodeId];
  const canRun = sources.length > 0 && !running && !state.preparing && !blockedReason;
  const count = sources.length;
  const done = stats.status !== "idle" && stats.status !== "running";
  const delivered = delivery?.files.length ?? 0;
  // Only the images that made it count towards what the run saved.
  const savedFrom = sources.reduce(
    (sum, source) => sum + (stats.sources[source.key]?.status === "done" ? (source.meta.size ?? 0) : 0),
    0,
  );
  const isComplete = done && stats.status === "complete" && !blockedReason;

  const status =
    blockedReason && !running
      ? blockedReason
      : running
        ? `Working on ${formatCount(Math.min(count, stats.finishedItems + 1))} of ${formatCount(count)}…`
        : done && stats.status === "complete"
          ? `${plural(delivered, "file")} from ${plural(count, "image")} in ${formatDuration(stats.ms)}`
          : done && stats.status === "cancelled"
            ? "Cancelled. The images that finished can still be downloaded."
            : count === 0
              ? "Add images to start."
              : state.estimate
                ? `${plural(count, "image")} ready · ${describeEstimate(state.estimate)}`
                : `${plural(count, "image")} ready`;

  const run = async () => {
    await controller.start({ singleFileAsIs: true, pipelineRuns: countRun?.() });
  };

  return (
    <VStack gap={3}>
      {state.error ? <Banner status="error" title="The run stopped" description={state.error} /> : null}
      {running ? (
        <ProgressBar label="Progress" isLabelHidden value={stats.finishedItems} max={Math.max(1, count)} />
      ) : null}
      {isComplete && !running ? (
        <RunOutcome before={savedFrom} after={delivery?.bytes ?? 0} detail={status} />
      ) : (
        <Text type="supporting" hasTabularNumbers>
          {status}
        </Text>
      )}
      {/* The keys keep Cancel its own button. Without them it is the pressed Run button, still busy. */}
      {running ? (
        <Button
          key="cancel"
          label="Cancel"
          variant="secondary"
          size="lg"
          width="100%"
          onClick={() => controller.cancel()}
        />
      ) : delivery?.archive ? (
        <HStack gap={2}>
          <span className="min-w-0 flex-1">
            <Button
              label={delivery.files.length === 1 ? "Download" : `Download ZIP of ${formatCount(delivery.files.length)}`}
              variant="primary"
              size="lg"
              width="100%"
              icon={<Icon icon={Download} size="sm" />}
              onClick={() => downloadDelivery(delivery, surface)}
            />
          </span>
          <Button label="Run again" variant="secondary" size="lg" isDisabled={!canRun} clickAction={run} />
        </HStack>
      ) : (
        <Button
          key="run"
          label={runLabel}
          variant="primary"
          size="lg"
          width="100%"
          isDisabled={!canRun}
          isLoading={running}
          clickAction={run}
        />
      )}
    </VStack>
  );
}
