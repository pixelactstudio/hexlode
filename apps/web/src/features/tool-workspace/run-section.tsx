import { useEffect, useRef } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Download } from "lucide-react";
import { motion } from "motion/react";

import { describeDuration } from "@hexlode/core/engine";
import { isWaiting, sizeOutcome } from "#/features/runs/run-results";
import {
  downloadDelivery,
  type RunController,
  type RunControllerState,
  type Surface,
} from "#/features/runs/run-controller";
import { formatBytes, formatCount, formatDuration } from "#/lib/format";

function plural(count: number, noun: string) {
  return `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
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
  // Images added since the run began are not part of it, so its counts leave them out.
  const waiting = sources.filter((source) => isWaiting(state, source.key)).length;
  const count = sources.length - waiting;
  const done = stats.status !== "idle" && stats.status !== "running";
  const delivered = delivery?.files.length ?? 0;
  // Only the images that made it count towards what the run saved.
  const savedFrom = sources.reduce(
    (sum, source) => sum + (stats.sources[source.key]?.status === "done" ? (source.meta.size ?? 0) : 0),
    0,
  );
  const isComplete = done && stats.status === "complete" && !blockedReason;

  const outcome =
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
                ? `${plural(count, "image")} ready · ${describeDuration(state.estimate.seconds)}`
                : `${plural(count, "image")} ready`;
  const later = waiting > 0 ? `${plural(waiting, "image")} waiting for the next run` : "";
  const status = [outcome, later].filter(Boolean).join(outcome.endsWith(".") ? " " : " · ");

  const run = async () => {
    await controller.start({ singleFileAsIs: true, pipelineRuns: countRun?.() });
  };

  // Adding images and each step of a run replace the button that had the focus, which the browser
  // then gives to the page. It goes on to the next button, unless the user moved it elsewhere.
  const actions = useRef<HTMLDivElement>(null);
  const step = running ? "running" : delivery?.archive ? "download" : canRun ? "run" : "waiting";
  useEffect(() => {
    if (step !== "run" && step !== "download") return;
    if (document.activeElement && document.activeElement !== document.body) return;
    actions.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [step]);

  return (
    <VStack gap={3}>
      {state.error ? <Banner status="error" title="The run stopped" description={state.error} /> : null}
      {stats.warningMessages.map((warning) => (
        <Banner key={warning} status="warning" title={warning} />
      ))}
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
      <div ref={actions}>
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
                label={
                  delivery.files.length === 1 ? "Download" : `Download ZIP of ${formatCount(delivery.files.length)}`
                }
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
      </div>
    </VStack>
  );
}
