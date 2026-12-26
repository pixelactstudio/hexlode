import { AspectRatio } from "@astryxdesign/core/AspectRatio";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Grid } from "@astryxdesign/core/Grid";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Pagination } from "@astryxdesign/core/Pagination";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { ArrowDownWideNarrow, ChevronDown, ChevronUp, Download, LayoutGrid, Maximize2, Rows3 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type CSSProperties, useEffect, useEffectEvent, useState } from "react";

import type { Delivery, SourceItem } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import { createThumbnailer } from "#/features/previews/thumbnailer";
import { deliveryFile } from "#/features/runs/delivery-files";
import { createThumbnailWorker } from "#/features/runs/engine-runtime";
import { RESULT_STATUS } from "#/features/runs/result-status";
import { ResultsTable } from "#/features/runs/results-table";
import { downloadDelivery, downloadResult, type RunControllerState } from "#/features/runs/run-controller";
import {
  chooseResults,
  type OutputResult,
  outputResults,
  type ResultFilter,
  type ResultOrder,
  resultCounts,
} from "#/features/runs/run-results";
import { ResultViewer } from "#/features/studio/result-viewer";
import { RESULT_THUMBNAIL_EDGE, RESULTS_DRAWER_HEIGHT, RESULTS_PAGE_SIZE } from "#/features/studio/constants";
import {
  canOpen,
  fileKind,
  groupBySource,
  headerSize,
  makesSeveral,
  pageOf,
  resultOutputs,
  renamedNote,
} from "#/features/studio/results-view";
import { createThumbnailQueue, type ThumbnailQueue } from "#/features/studio/thumbnail-queue";
import type { Size } from "#/features/studio/viewer-math";
import { formatBytes, formatChange, formatCount } from "#/lib/format";

interface DeliveredFile {
  delivery: Delivery;
  place: number;
}

let thumbnails: ThumbnailQueue<DeliveredFile> | undefined;
const deliveryIds = new WeakMap<Delivery, number>();
let lastDeliveryId = 0;
/** Pixel sizes read while drawing thumbnails, by thumbnail key. */
const pixelSizes = new Map<string, Size>();

function resultThumbnails() {
  if (!thumbnails) {
    const thumbnailer = createThumbnailer(createThumbnailWorker, { edge: RESULT_THUMBNAIL_EDGE });
    thumbnails = createThumbnailQueue<DeliveredFile>(
      async ({ delivery, place }, name) => {
        const file = await deliveryFile(delivery, place);
        if (!file) throw new Error("The file is not in the delivery.");
        const size = await headerSize(file);
        if (size) pixelSizes.set(thumbnailKey(delivery, place), size);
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

/** A drawn thumbnail, the file it shows and that file's pixel size. */
interface DrawnResult {
  delivery: Delivery;
  place: number;
  name: string;
  url: string | null;
  size: Size | undefined;
}

/** The result's thumbnail: `url` is undefined while it is drawn, null when there is none. */
function useResultThumbnail(
  delivery: Delivery | undefined,
  result: OutputResult,
): { url: string | null | undefined; size?: Size } {
  const [drawn, setDrawn] = useState<DrawnResult | null>(null);
  const { place, name } = result;
  useEffect(() => {
    if (!delivery || place === undefined) return;
    const key = thumbnailKey(delivery, place);
    return resultThumbnails().want(key, { delivery, place }, name, (url) =>
      setDrawn({ delivery, place, name, url, size: pixelSizes.get(key) }),
    );
  }, [delivery, place, name]);
  if (!delivery || place === undefined) return { url: null };
  // A thumbnail drawn for another file is not this one's: it is still being drawn.
  if (!drawn || drawn.delivery !== delivery || drawn.place !== place || drawn.name !== name) return { url: undefined };
  return drawn;
}

/** A card's last line: the file's size, beside the source's when no heading gives it. */
function SizeLine({ result, grouped }: { result: OutputResult; grouped: boolean }) {
  const { before, after } = result;
  if (after === null) {
    return (
      <Text type="supporting" hasTabularNumbers maxLines={1}>
        {before === null ? RESULT_STATUS[result.status].label : formatBytes(before)}
      </Text>
    );
  }
  return (
    <HStack gap={2} vAlign="center" hAlign="between">
      <Text type="supporting" hasTabularNumbers maxLines={1}>
        {before === null || grouped ? formatBytes(after) : `${formatBytes(before)} → ${formatBytes(after)}`}
      </Text>
      {before !== null ? (
        <Badge variant={after <= before ? "success" : "warning"} label={formatChange(before, after)} />
      ) : null}
    </HStack>
  );
}

/** What a card shows in place of the picture: a thumbnail, or why there is none. */
function ResultPicture({
  result,
  delivery,
  url,
}: {
  result: OutputResult;
  delivery: Delivery | undefined;
  url: string | null | undefined;
}) {
  if (result.status !== "done") {
    const status = RESULT_STATUS[result.status];
    return (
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
    );
  }
  if (delivery && !delivery.archive) return <Text type="supporting">Saved to the folder</Text>;
  const kind = fileKind(result.name);
  if (kind.view === "none") {
    return (
      <Text type="label" weight="semibold">
        {`${kind.label} file`}
      </Text>
    );
  }
  if (url) return <img src={url} alt={result.name} className="max-h-full max-w-full object-contain" />;
  return url === undefined ? <Skeleton radius={1} /> : <Text type="supporting">No preview</Text>;
}

function ResultCard({
  result,
  delivery,
  grouped,
  onOpen,
}: {
  result: OutputResult;
  delivery: Delivery | undefined;
  grouped: boolean;
  onOpen: (id: string) => void;
}) {
  const kind = fileKind(result.name);
  const opens = canOpen(result, delivery);
  const { url, size } = useResultThumbnail(opens && kind.view !== "none" ? delivery : undefined, result);
  const place = result.place;
  const content = (
    <VStack gap={2}>
      <div className="relative">
        <AspectRatio ratio={4 / 3}>
          <span className="bg-muted flex h-full w-full items-center justify-center overflow-hidden rounded">
            <ResultPicture result={result} delivery={delivery} url={url} />
          </span>
        </AspectRatio>
        {opens && delivery && place !== undefined ? (
          <span className="absolute top-1.5 right-1.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
            <IconButton
              label={`Download ${result.name}`}
              tooltip="Download"
              icon={<Download size={16} />}
              variant="secondary"
              size="sm"
              onClick={() => void downloadResult(delivery, place, "studio")}
            />
          </span>
        ) : null}
      </div>
      <VStack gap={0.5}>
        <Text type="label" maxLines={1}>
          {result.name}
        </Text>
        {result.status === "done" ? (
          <Text type="supporting" hasTabularNumbers maxLines={1}>
            {size ? `${kind.label} · ${size.width} × ${size.height}` : kind.label}
          </Text>
        ) : null}
        <SizeLine result={result} grouped={grouped} />
      </VStack>
    </VStack>
  );
  if (!opens) {
    return (
      <Card padding={2} variant={result.status === "done" ? "default" : "muted"}>
        {content}
      </Card>
    );
  }
  return (
    <ClickableCard label={`Open ${result.name}`} padding={2} className="group" onClick={() => onOpen(result.id)}>
      {content}
    </ClickableCard>
  );
}

/** A table row's buttons, or where the file went when it cannot be read back. */
function RowActions({
  result,
  delivery,
  onOpen,
}: {
  result: OutputResult;
  delivery: Delivery | undefined;
  onOpen: (id: string) => void;
}) {
  if (result.status !== "done" || !delivery) return null;
  if (!delivery.archive) return <Text type="supporting">In the folder</Text>;
  const place = result.place;
  if (place === undefined) return null;
  return (
    <HStack gap={1} hAlign="end">
      <IconButton
        label={`Open ${result.name}`}
        tooltip="Open"
        icon={<Maximize2 size={16} />}
        variant="ghost"
        size="sm"
        onClick={() => onOpen(result.id)}
      />
      <IconButton
        label={`Download ${result.name}`}
        tooltip="Download"
        icon={<Download size={16} />}
        variant="ghost"
        size="sm"
        onClick={() => void downloadResult(delivery, place, "studio")}
      />
    </HStack>
  );
}

/** Which source the results under it came from. */
function GroupHeading({ results, source }: { results: OutputResult[]; source: SourceItem | undefined }) {
  const [first] = results;
  const name = source?.meta.name ?? (first.status === "refused" ? "Refused files" : "Combined files");
  const count = `${formatCount(results.length)} ${results.length === 1 ? "result" : "results"}`;
  return (
    <HStack gap={2} vAlign="center">
      <Text type="label" weight="semibold" maxLines={1}>
        {name}
      </Text>
      <Text type="supporting" hasTabularNumbers>
        {source?.meta.size === undefined ? count : `${formatBytes(source.meta.size)} · ${count}`}
      </Text>
    </HStack>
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
 * size change, or a table, under a heading per source when one image made several files. A result
 * opens large and downloads on its own. They sort by bytes saved or narrow to the files that
 * failed or skipped, each with its reason. Long runs are shown a page at a time.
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
  const [openId, setOpenId] = useState<string | null>(null);

  // Every finished run opens the drawer on its first page.
  const finished = outputs.length > 0 ? run.stats.deliveries : null;
  const [seen, setSeen] = useState(finished);
  if (finished !== seen) {
    setSeen(finished);
    if (finished) {
      setPage(1);
      setOpenId(null);
    }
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
  // A filter with nothing left to show, as after a better run, falls back to all.
  const shownFilter = filter === "all" || counts[filter] > 0 ? filter : "all";
  const shown = chooseResults(results, { filter: shownFilter, order });
  const visible = pageOf(shown, page, RESULTS_PAGE_SIZE);
  const delivery = run.stats.deliveries[output.id];
  // Sorting by bytes saved mixes the sources, so only file order has headings.
  const grouped = order === "files" && makesSeveral(results);
  const groups = grouped ? groupBySource(visible) : [{ key: "all", results: visible }];
  // A heading counts all of its source's results, not only the ones on this page.
  const bySource = new Map(groupBySource(results).map((group) => [group.key, group.results]));

  return (
    <section aria-label="Results" className="border-border bg-surface border-t">
      <HStack gap={3} paddingInline={3} paddingBlock={2} vAlign="center" hAlign="between" wrap="wrap">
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
        <HStack gap={2} vAlign="center">
          {open && counts.failed + counts.skipped > 0 ? (
            <SegmentedControl
              label="Show"
              size="sm"
              value={shownFilter}
              onChange={(value) => {
                setFilter(value as ResultFilter);
                setPage(1);
              }}
            >
              <SegmentedControlItem value="all" label="All" />
              {counts.failed > 0 ? (
                <SegmentedControlItem value="failed" label={`Failed ${formatCount(counts.failed)}`} />
              ) : null}
              {counts.skipped > 0 ? (
                <SegmentedControlItem value="skipped" label={`Skipped ${formatCount(counts.skipped)}`} />
              ) : null}
            </SegmentedControl>
          ) : null}
          {open && results.length > 1 ? (
            <ToggleButton
              label="Most saved"
              size="sm"
              icon={<ArrowDownWideNarrow size={14} />}
              isPressed={order === "saved"}
              onPressedChange={(pressed) => {
                setOrder(pressed ? "saved" : "files");
                setPage(1);
              }}
            />
          ) : null}
          {open ? (
            <SegmentedControl
              label="View"
              size="sm"
              value={view}
              onChange={(value) => setView(value as "grid" | "table")}
            >
              <SegmentedControlItem value="grid" label="Grid" isLabelHidden icon={<LayoutGrid size={14} />} />
              <SegmentedControlItem value="table" label="Table" isLabelHidden icon={<Rows3 size={14} />} />
            </SegmentedControl>
          ) : null}
          {delivery?.archive ? (
            <Button
              label="Download all"
              size="sm"
              variant="secondary"
              icon={<Icon icon={Download} size="sm" />}
              onClick={() => downloadDelivery(delivery, "studio")}
            />
          ) : delivery && delivery.files.length > 0 ? (
            <Text type="supporting">{["Saved to the folder", renamedNote(delivery)].filter(Boolean).join(". ")}</Text>
          ) : null}
        </HStack>
      </HStack>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key="results"
            className="overflow-hidden"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 40 }}
          >
            {/* Taller on a tall window, never shorter than the floor. */}
            <div
              className="border-border h-[clamp(var(--floor),38vh,32.5rem)] overflow-y-auto border-t"
              style={{ "--floor": `${RESULTS_DRAWER_HEIGHT}px` } as CSSProperties}
            >
              <VStack gap={4} padding={3}>
                {groups.map((group) => (
                  <VStack key={group.key} gap={2}>
                    {grouped ? (
                      <GroupHeading
                        results={bySource.get(group.key) ?? group.results}
                        source={run.sources.find((source) => source.key === group.key)}
                      />
                    ) : null}
                    {view === "grid" ? (
                      <Grid columns={{ minWidth: 200 }} gap={3}>
                        {group.results.map((result) => (
                          <ResultCard
                            key={result.id}
                            result={result}
                            delivery={delivery}
                            grouped={grouped}
                            onOpen={setOpenId}
                          />
                        ))}
                      </Grid>
                    ) : (
                      <ResultsTable
                        rows={group.results}
                        actions={(result) => <RowActions result={result} delivery={delivery} onOpen={setOpenId} />}
                      />
                    )}
                  </VStack>
                ))}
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
      <ResultViewer
        results={shown.filter((result) => canOpen(result, delivery))}
        openId={openId}
        onOpen={setOpenId}
        delivery={delivery}
        sources={run.sources}
      />
    </section>
  );
}
