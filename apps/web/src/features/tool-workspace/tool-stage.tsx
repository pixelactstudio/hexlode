import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";

import type { Delivery, ItemMeta, SourceItem } from "@hexlode/core/engine";
import { displaySize, type StripOptions } from "@hexlode/core/images";
import { productRegistry } from "@hexlode/core/nodes";
import type { CropSettings, ImagesToPdfSettings, Pipeline, PipelineNode } from "@hexlode/format";
import { createPreviewWorker } from "#/features/runs/engine-runtime";
import type { ResultRow } from "#/features/runs/run-results";
import { useController } from "#/features/runs/use-run-controller";
import { VIEWER_DEFAULT_HEIGHT } from "#/features/studio/constants";
import { ImageStage } from "#/features/studio/image-stage";
import { createViewerStore } from "#/features/studio/viewer-store";
import { captionFacts, type FileFacts, formatLabel } from "#/features/tool-workspace/caption";
import { PAGE_EDGE } from "#/features/tool-workspace/constants";
import { CropStage } from "#/features/tool-workspace/crop-stage";
import { createLivePreview } from "#/features/tool-workspace/live-preview";
import { MetadataStage } from "#/features/tool-workspace/metadata-stage";
import { describePage, pageLayout } from "#/features/tool-workspace/pdf-page";
import { PdfStage } from "#/features/tool-workspace/pdf-stage";
import { expectedAt } from "#/features/tool-workspace/preview-plan";
import { SideSwitch, StageCaption, ZoomControls } from "#/features/tool-workspace/stage-caption";
import { comparisonOf, makesSeveralFiles, stagePlan } from "#/features/tool-workspace/stage-plan";
import { useOriginal, useSavedFile } from "#/features/tool-workspace/use-stage-images";
import { formatCount } from "#/lib/format";

const LEFT_OUT = "The pipeline leaves this image out.";

/** A node's settings with its defaults filled in, or null while they are not valid. */
function settingsOf<T>(node: PipelineNode) {
  try {
    return productRegistry.get(node.type)?.parseSettings(node.settings) as T;
  } catch {
    return null;
  }
}

/** What the engine expects to leave a node, or null when only a render can tell. */
function expected(pipeline: Pipeline, meta: ItemMeta, nodeId: string) {
  try {
    return expectedAt(pipeline, productRegistry, meta, nodeId);
  } catch {
    return null;
  }
}

function Waiting({ label }: { label: string }) {
  return (
    <div className="bg-muted flex min-h-0 flex-1 items-center justify-center">
      <Spinner size="lg" shade="subtle" aria-label={label} />
    </div>
  );
}

/**
 * The stage of a tool page: one image as the tool changes it, following the settings, and after a
 * run the file it saved. The caption under it holds the facts before and after.
 */
export function ToolStage({
  source,
  count,
  pipeline,
  outputNodeId,
  delivery,
  result,
  places,
  blockedReason,
}: {
  source: SourceItem;
  /** How many images there are, for the page numbers of a PDF. */
  count: number;
  pipeline: Pipeline;
  outputNodeId: string;
  delivery: Delivery | undefined;
  /** How the last run went for this image. */
  result: ResultRow | undefined;
  /** The places in the delivery of the files made from this image. */
  places: readonly number[] | undefined;
  blockedReason?: string | null;
}) {
  const [viewer] = useState(() => createViewerStore({ open: true, height: VIEWER_DEFAULT_HEIGHT }, () => {}));
  const view = useSyncExternalStore(viewer.subscribe, viewer.getState, viewer.getState);
  const [side, setSide] = useState<"before" | "after">("after");
  const live = useController(() => createLivePreview({ registry: productRegistry, createWorker: createPreviewWorker }));
  const liveState = useSyncExternalStore(live.subscribe, live.getState, live.getState);
  const original = useOriginal(source);
  const saved = useSavedFile(delivery, places);

  const { file, key, meta } = source;
  const plan = stagePlan(pipeline, outputNodeId);
  const imageNodeId = plan.kind === "pdf" ? plan.imageNodeId : plan.kind === "image" ? outputNodeId : null;
  const largestEdge = plan.kind === "pdf" ? PAGE_EDGE : undefined;
  // Once a run saved files for this image, the stage shows those and needs no preview.
  const hasSaved = delivery !== undefined && places !== undefined && places.length > 0;
  useEffect(() => {
    if (hasSaved || !file) return;
    live.show({ key, file, meta, pipeline, outputNodeId, imageNodeId, largestEdge });
  }, [live, hasSaved, key, file, meta, pipeline, outputNodeId, imageNodeId, largestEdge]);

  const preview = liveState.key === key ? liveState : null;
  const before: FileFacts = { format: meta.format, ...displaySize(meta), size: meta.size };
  const upright = displaySize(meta);
  const foreseen = expected(pipeline, meta, outputNodeId);
  const several = makesSeveralFiles(pipeline) || (foreseen?.length ?? 0) > 1 || (places?.length ?? 0) > 1;

  let after: FileFacts | null = null;
  if (saved?.image) {
    const { meta: savedMeta } = saved.image;
    after = { format: savedMeta.format, ...displaySize(savedMeta), size: saved.size };
  } else if (preview?.facts) {
    // The engine knows the new dimensions at once; the size follows with the render.
    after = { ...preview.facts, ...(foreseen?.[0]?.width ? displaySize(foreseen[0]) : {}) };
  } else if (foreseen?.[0]?.width && !hasSaved) {
    after = displaySize(foreseen[0]);
  }

  const failure =
    result?.status === "failed"
      ? result.detail || "This image failed."
      : result?.status === "skipped"
        ? result.detail || LEFT_OUT
        : null;
  const isSettled = preview !== null && !preview.working && !hasSaved;
  const made = preview?.facts && !preview.facts.width ? formatLabel(preview.facts.format) : undefined;
  let notice = blockedReason || failure || (hasSaved ? null : preview?.error) || null;
  if (!notice && isSettled && !preview.facts) notice = LEFT_OUT;

  const originalUrl = original ?? undefined;
  let body: ReactNode;
  let controls: ReactNode;
  let note: string | undefined;
  let facts = captionFacts(before, after);

  const cropSettings = plan.kind === "crop" && !saved ? settingsOf<CropSettings>(plan.node) : null;
  const stripSettings = plan.kind === "metadata" ? settingsOf<StripOptions>(plan.node) : null;
  const pdfSettings = plan.kind === "pdf" ? settingsOf<ImagesToPdfSettings>(plan.node) : null;
  if (cropSettings) {
    body = originalUrl ? (
      <CropStage url={originalUrl} name={meta.name} settings={cropSettings} size={upright} />
    ) : (
      <Waiting label="Loading the image" />
    );
  } else if (stripSettings) {
    body = <MetadataStage source={source} url={saved?.image?.url ?? originalUrl} options={stripSettings} />;
  } else if (plan.kind === "pdf" && pdfSettings) {
    const onPage = expected(pipeline, meta, plan.imageNodeId)?.[0] ?? meta;
    const page = pageLayout(pdfSettings, displaySize(onPage));
    const label = `Page ${formatCount(source.index + 1)} of ${formatCount(count)}`;
    body = <PdfStage url={preview?.image ?? originalUrl} name={meta.name} page={page} label={label} />;
    // Every image goes into one file, so a single image has no size of its own to show.
    facts = [{ id: "format", text: label }];
    note = describePage(pdfSettings, page);
  } else {
    const resultUrl = saved?.image?.url ?? preview?.image;
    const shape = after?.width && after.height ? { width: after.width, height: after.height } : upright;
    const comparison = comparisonOf(upright, shape);
    const isSplit = comparison === "split" && resultUrl !== undefined && originalUrl !== undefined;
    const showsBefore = comparison === "switch" && side === "before" && originalUrl !== undefined;
    // Until the first preview is ready, the original stands in for it.
    const image = showsBefore ? originalUrl : (resultUrl ?? originalUrl);
    body = image ? (
      <ImageStage
        viewer={viewer}
        state={{ ...view, mode: isSplit ? "compare" : "output" }}
        shown={{ image, reference: isSplit ? originalUrl : undefined }}
        againstLabel="Before"
        outputLabel="After"
        alt={resultUrl && !showsBefore ? `${meta.name} after` : meta.name}
      />
    ) : original === null && isSettled ? (
      <div className="bg-muted min-h-0 flex-1" />
    ) : (
      <Waiting label="Loading the image" />
    );
    controls = image ? (
      <div className="flex flex-wrap items-center gap-2">
        {comparison === "switch" && resultUrl ? <SideSwitch side={side} onChange={setSide} /> : null}
        <ZoomControls viewer={viewer} state={view} />
      </div>
    ) : undefined;
  }

  const savedName = saved && !saved.image ? saved.name : undefined;
  if (plan.kind === "image" && (made || savedName)) {
    note = savedName ? `Saved as ${savedName}` : `Makes a ${made} file`;
    facts = captionFacts(before, null);
  } else if (several && plan.kind === "image") {
    // One of several files says nothing about how much smaller the image became.
    note = "The first of several files";
    facts = facts.filter((fact) => fact.id !== "size");
  } else if (saved) {
    note = `Saved as ${saved.name}`;
  }

  return (
    <>
      <div className="relative flex h-[52dvh] min-h-64 flex-col lg:h-auto lg:min-h-0 lg:flex-1">
        {body}
        {notice ? (
          <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center">
            <span role="status" className="bg-popover border-border rounded-lg border px-4 py-2 shadow-md">
              <Text type="label">{notice}</Text>
            </span>
          </div>
        ) : null}
      </div>
      <StageCaption
        name={meta.name}
        facts={facts}
        note={note}
        isWorking={preview?.working === true && !hasSaved}
        controls={controls}
      />
    </>
  );
}
