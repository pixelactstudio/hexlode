import { AspectRatio } from "@astryxdesign/core/AspectRatio";
import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { Center } from "@astryxdesign/core/Center";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Pagination } from "@astryxdesign/core/Pagination";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { ChevronDown, ChevronUp, LayoutGrid, Rows3 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useEffectEvent, useState } from "react";

import type { Delivery } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import { createThumbnailer } from "#/features/previews/thumbnailer";
import { deliveryFile } from "#/features/runs/delivery-files";
import { createThumbnailWorker } from "#/features/runs/engine-runtime";
import { ResultsTable } from "#/features/runs/results-table";
import type { RunControllerState } from "#/features/runs/run-controller";
import {
  chooseResults,
  type OutputResult,
  outputResults,
  type ResultFilter,
  type ResultOrder,
  resultCounts,
} from "#/features/runs/run-results";
import { RESULT_THUMBNAIL_EDGE, RESULTS_DRAWER_HEIGHT, RESULTS_PAGE_SIZE } from "#/features/studio/constants";
import { pageOf, resultOutputs } from "#/features/studio/results-view";
import { createThumbnailQueue, type ThumbnailQueue } from "#/features/studio/thumbnail-queue";
import { formatBytes, formatChange, formatCount } from "#/lib/format";

interface DeliveredFile {
  delivery: Delivery;
  place: number;
}

let thumbnails: ThumbnailQueue<DeliveredFile> | undefined;
const deliveryIds = new WeakMap<Delivery, number>();
let lastDeliveryId = 0;

function resultThumbnails() {
  if (!thumbnails) {
    const thumbnailer = createThumbnailer(createThumbnailWorker, { edge: RESULT_THUMBNAIL_EDGE });
    thumbnails = createThumbnailQueue<DeliveredFile>(
      async ({ delivery, place }, name) => {
        const file = await deliveryFile(delivery, place);
        if (!file) throw new Error("The file is not in the delivery.");
        return thumbnailer.render(file, name);
      },
      { first: "oldest" },
    );
  }
  return thumbnails;
}

/** A key per delivered file, new for every run's delivery. */
function thumbnailKey(delivery: Delivery, place: number) {
  let id = deliveryIds.get(delivery);
  if (id === undefined) {
    lastDeliveryId += 1;
    id = lastDeliveryId;
    deliveryIds.set(delivery, id);
  }
  return `${id}:${place}`;
}

const STATUS = {
  waiting: { dot: "neutral", label: "Waiting" },
  running: { dot: "accent", label: "Working" },
  done: { dot: "success", label: "Done" },
  skipped: { dot: "warning", label: "Skipped" },
  failed: { dot: "error", label: "Failed" },
  refused: { dot: "error", label: "Refused" },
} as const;

/** A drawn thumbnail and the file it shows. */
interface DrawnResult {
  delivery: Delivery;
  place: number;
  name: string;
  url: string | null;
}

/** The result's thumbnail: undefined while it is drawn, null when there is none. */
function useResultThumbnail(delivery: Delivery | undefined, result: OutputResult) {
  const [drawn, setDrawn] = useState<DrawnResult | null>(null);
  const { place, name } = result;
  useEffect(() => {
    if (!delivery || place === undefined) return;
    return resultThumbnails().want(thumbnailKey(delivery, place), { delivery, place }, name, (url) =>
      setDrawn({ delivery, place, name, url }),
    );
  }, [delivery, place, name]);
  if (!delivery || place === undefined) return null;
  // A thumbnail drawn for another file is not this one's: it is still being drawn.
  if (!drawn || drawn.delivery !== delivery || drawn.place !== place || drawn.name !== name) return undefined;
  return drawn.url;
}

function SizeLine({ result }: { result: OutputResult }) {
  const { before, after } = result;
  if (after === null) {
    return (
      <Text type="supporting" hasTabularNumbers maxLines={1}>
        {before === null ? STATUS[result.status].label : formatBytes(before)}
      </Text>
    );
  }
  return (
    <HStack gap={2} vAlign="center" hAlign="between">
      <Text type="supporting" hasTabularNumbers maxLines={1}>
        {before === null ? formatBytes(after) : `${formatBytes(before)} → ${formatBytes(after)}`}
      </Text>
      {before !== null ? (
        <Badge variant={after <= before ? "success" : "warning"} label={formatChange(before, after)} />
      ) : null}
    </HStack>
  );
}

function ResultCard({ result, delivery }: { result: OutputResult; delivery: Delivery | undefined }) {
  const url = useResultThumbnail(result.status === "done" ? delivery : undefined, result);
  const status = STATUS[result.status];
  return (
    <Card padding={2} variant={result.status === "done" ? "default" : "muted"}>
      <VStack gap={2}>
        <AspectRatio ratio={4 / 3}>
          <span className="bg-muted flex h-full w-full items-center justify-center overflow-hidden rounded">
            {result.status === "done" ? (
              url ? (
                <img src={url} alt={result.name} className="max-h-full max-w-full object-contain" />
              ) : url === undefined ? (
                <Skeleton radius={1} />
              ) : (
                <Text type="supporting">No preview</Text>
              )
            ) : (
              <VStack gap={1.5} padding={3} hAlign="center">
                <HStack gap={1.5} vAlign="center">
                  <StatusDot variant={status.dot} label={status.label} />
                  <Text type="label" weight="semibold">
                    {status.label}
                  </Text>
                </HStack>
                {result.detail ? (
                  <Text type="supporting" maxLines={3}>
                    {result.detail}
                  </Text>
                ) : null}
              </VStack>
            )}
          </span>
        </AspectRatio>
        <VStack gap={0.5}>
          <Text type="label" maxLines={1}>
            {result.name}
          </Text>
          <SizeLine result={result} />
        </VStack>
      </VStack>
    </Card>
  );
}

function summary(results: OutputResult[]) {
  const counts = resultCounts(results);
  const parts = [`${formatCount(counts.done)} saved`];
  if (counts.failed) parts.push(`${formatCount(counts.failed)} failed`);
  if (counts.skipped) parts.push(`${formatCount(counts.skipped)} skipped`);
  if (counts.done > 0 && counts.before > 0) {
    parts.push(
      `${formatBytes(counts.before)} → ${formatBytes(counts.after)} (${formatChange(counts.before, counts.after)})`,
    );
  }
  return parts.join(" · ");
}

/**
 * After a run, a drawer under the canvas with what each Output node saved: thumbnails with the
 * size change, or a table, sorted by bytes saved or narrowed to the files that failed or skipped,
 * each with its reason. Long runs are shown a page at a time.
 */
export function ResultsDrawer({
  pipeline,
  run,
  isOpen: open,
  onOpenChange: setOpen,
}: {
  pipeline: Pipeline;
  run: RunControllerState;
  /** Whether the results show. The page folds them while the Viewer is open, so one panel shows. */
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const outputs = resultOutputs(pipeline, run.stats);
  const [chosen, setChosen] = useState<string | null>(null);
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [order, setOrder] = useState<ResultOrder>("files");
  const [view, setView] = useState<"grid" | "table">("grid");
  const [page, setPage] = useState(1);

  // Every finished run opens the drawer on its first page.
  const finished = outputs.length > 0 ? run.stats.deliveries : null;
  const [seen, setSeen] = useState(finished);
  if (finished !== seen) {
    setSeen(finished);
    if (finished) setPage(1);
  }
  // Opening is the page's state, so it changes after this render rather than during it, and only
  // when a new run finishes.
  const openForRun = useEffectEvent(() => setOpen(true));
  useEffect(() => {
    if (finished) openForRun();
  }, [finished]);

  if (run.running || outputs.length === 0) return null;
  const output = outputs.find((candidate) => candidate.id === chosen) ?? outputs[0];
  const results = outputResults(run, output.id);
  const counts = resultCounts(results);
  const shown = chooseResults(results, { filter, order });
  const visible = pageOf(shown, page, RESULTS_PAGE_SIZE);
  const delivery = run.stats.deliveries[output.id];

  return (
    <div className="border-border bg-surface border-t">
      <HStack gap={3} paddingInline={3} paddingBlock={2} vAlign="center" hAlign="between">
        <HStack gap={2} vAlign="center">
          <IconButton
            label={open ? "Hide results" : "Show results"}
            tooltip={open ? "Hide results" : "Show results"}
            icon={open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
            variant="ghost"
            size="sm"
            onClick={() => setOpen(!open)}
          />
          <Text type="label" weight="semibold">
            Results
          </Text>
          {outputs.length > 1 ? (
            <SegmentedControl
              label="Output node"
              size="sm"
              value={output.id}
              onChange={(id) => {
                setChosen(id);
                setPage(1);
              }}
            >
              {outputs.map((candidate) => (
                <SegmentedControlItem key={candidate.id} value={candidate.id} label={candidate.label} />
              ))}
            </SegmentedControl>
          ) : (
            <Text type="supporting">{output.label}</Text>
          )}
          <Text type="supporting" hasTabularNumbers maxLines={1}>
            {summary(results)}
          </Text>
        </HStack>
        {open ? (
          <HStack gap={2} vAlign="center">
            <SegmentedControl
              label="Show"
              size="sm"
              value={filter}
              onChange={(value) => {
                setFilter(value as ResultFilter);
                setPage(1);
              }}
            >
              <SegmentedControlItem value="all" label="All" />
              <SegmentedControlItem value="failed" label={`Failed ${formatCount(counts.failed)}`} />
              <SegmentedControlItem value="skipped" label={`Skipped ${formatCount(counts.skipped)}`} />
            </SegmentedControl>
            <SegmentedControl
              label="Order"
              size="sm"
              value={order}
              onChange={(value) => {
                setOrder(value as ResultOrder);
                setPage(1);
              }}
            >
              <SegmentedControlItem value="files" label="File order" />
              <SegmentedControlItem value="saved" label="Most saved" />
            </SegmentedControl>
            <SegmentedControl
              label="View"
              size="sm"
              value={view}
              onChange={(value) => setView(value as "grid" | "table")}
            >
              <SegmentedControlItem value="grid" label="Grid" isLabelHidden icon={<LayoutGrid size={14} />} />
              <SegmentedControlItem value="table" label="Table" isLabelHidden icon={<Rows3 size={14} />} />
            </SegmentedControl>
          </HStack>
        ) : null}
      </HStack>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key="results"
            className="overflow-hidden"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: RESULTS_DRAWER_HEIGHT, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 40 }}
          >
            <div className="border-border h-full overflow-y-auto border-t">
              <VStack gap={3} padding={3}>
                {visible.length === 0 ? (
                  <Center height={RESULTS_DRAWER_HEIGHT - 48}>
                    <EmptyState
                      title={filter === "failed" ? "Nothing failed" : "Nothing skipped"}
                      description="Every image that reached this Output was saved."
                    />
                  </Center>
                ) : view === "grid" ? (
                  <Grid columns={{ minWidth: 176 }} gap={3}>
                    {visible.map((result) => (
                      <ResultCard key={result.id} result={result} delivery={delivery} />
                    ))}
                  </Grid>
                ) : (
                  <ResultsTable rows={visible} />
                )}
                {shown.length > RESULTS_PAGE_SIZE ? (
                  <HStack hAlign="center">
                    <Pagination
                      page={page}
                      onChange={setPage}
                      totalItems={shown.length}
                      pageSize={RESULTS_PAGE_SIZE}
                      size="sm"
                      label="Result pages"
                    />
                  </HStack>
                ) : null}
              </VStack>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
