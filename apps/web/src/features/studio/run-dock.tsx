import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Download, ImagePlus, Play } from "lucide-react";
import { motion } from "motion/react";
import { useRef } from "react";

import { describeEstimate } from "@hexlode/core/engine";
import { downloadDelivery, type RunController, type RunControllerState } from "#/features/runs/run-controller";
import { isWaiting } from "#/features/runs/run-results";
import { IMAGE_ACCEPT } from "#/features/runs/file-drop";
import { ProgressRing } from "#/features/studio/run-visuals";
import { formatCount, formatDuration } from "#/lib/format";

function plural(count: number, noun: string) {
  return `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
}

/** Where the pipeline stands, in a few words: what is missing, what is ready or what it did. */
function statusOf(run: RunControllerState, saved: number, waiting: number) {
  const { stats, sources, estimate, running } = run;
  const later = waiting > 0 ? ` · ${plural(waiting, "image")} waiting for Run` : "";
  if (running) return `${formatCount(stats.finishedItems)} of ${formatCount(sources.length - waiting)}${later}`;
  if (sources.length === 0) return "Drop images anywhere, or";
  if (stats.status === "complete") return `${plural(saved, "file")} in ${formatDuration(stats.ms)}${later}`;
  if (stats.status === "cancelled") return `Cancelled${later}`;
  const images = plural(sources.length, "image");
  return estimate ? `${images} · ${describeEstimate(estimate)}` : images;
}

/**
 * The bar that floats over the bottom of the canvas: images in, Run, and the results out. It holds
 * everything a run needs, so the header keeps to the pipeline itself.
 */
export function RunDock({
  runs,
  run,
  hasOutput,
  onRun,
}: {
  runs: RunController;
  run: RunControllerState;
  hasOutput: boolean;
  onRun: () => Promise<void>;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const { running, sources, stats } = run;
  const hasImages = sources.length > 0;
  const deliveries = Object.values(stats.deliveries);
  const downloads = deliveries.filter((delivery) => delivery.archive);
  const saved = deliveries.reduce((sum, delivery) => sum + delivery.files.length, 0);
  const waiting = sources.filter((source) => isWaiting(run, source.key)).length;
  const progress = sources.length > waiting ? stats.finishedItems / (sources.length - waiting) : 0;
  const pick = () => picker.current?.click();
  return (
    <motion.div
      className="bg-popover border-border flex items-center gap-3 rounded-full border py-1.5 pr-1.5 pl-4 shadow-md"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 420, damping: 36 }}
    >
      {running ? <ProgressRing progress={progress} label={`${Math.round(progress * 100)}% done`} /> : null}
      <Text type="supporting" hasTabularNumbers maxLines={1}>
        {statusOf(run, saved, waiting)}
      </Text>
      <HStack gap={1} vAlign="center">
        {hasImages && !running ? (
          <IconButton
            label="Add images"
            tooltip="Add images"
            icon={<ImagePlus size={16} />}
            variant="ghost"
            size="sm"
            onClick={pick}
          />
        ) : null}
        {!running && downloads.length > 0 ? (
          <Button
            label={downloads.length === 1 ? "Download" : `Download ${downloads.length} ZIPs`}
            size="sm"
            icon={<Icon icon={Download} size="sm" />}
            onClick={() => {
              for (const delivery of downloads) downloadDelivery(delivery, "studio");
            }}
          />
        ) : null}
        {/* The keys keep Cancel its own button. Without them it is the pressed Run button, still busy. */}
        {running ? (
          <Button key="cancel" label="Cancel" size="sm" variant="secondary" onClick={() => runs.cancel()} />
        ) : hasImages ? (
          <Button
            key="run"
            label="Run"
            size="sm"
            icon={<Icon icon={Play} size="sm" />}
            variant="primary"
            tooltip={hasOutput ? undefined : "Add an Output node first, or nothing is saved."}
            isDisabled={!hasOutput || run.preparing}
            clickAction={onRun}
          />
        ) : (
          <Button
            key="add"
            label="Add images"
            size="sm"
            icon={<Icon icon={ImagePlus} size="sm" />}
            variant="primary"
            onClick={pick}
          />
        )}
      </HStack>
      <input
        ref={picker}
        type="file"
        hidden
        multiple
        accept={IMAGE_ACCEPT}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          if (files.length > 0) void runs.addFiles(files.map((file) => ({ file, relativePath: file.name })));
          event.target.value = "";
        }}
      />
    </motion.div>
  );
}
