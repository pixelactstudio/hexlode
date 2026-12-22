import { Card } from "@astryxdesign/core/Card";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";

import { IconTile, type Tone } from "#/features/app-shell/icon-tile";
import { FORMAT_LABELS, type ItemFormat, type NodeCategory, type Port } from "@hexlode/format";
import type { NodeStats } from "#/features/runs/run-stats";
import { iconOf, toneOf } from "#/features/studio/node-ui";
import { ProgressRing, TickingCount, TimeShareBar } from "#/features/studio/run-visuals";
import { useNodeActivity } from "#/features/studio/run-watch-context";
import type { NodeActivity } from "#/features/studio/run-watch";
import type { PreviewView } from "#/features/studio/studio-session";
import { formatBytes, formatCount, formatDuration } from "#/lib/format";

export const NODE_WIDTH = 224;

export interface PipelineNodeData extends Record<string, unknown> {
  type: string;
  label: string;
  category?: NodeCategory;
  /** One line saying what the settings do. */
  summary: string;
  hasInput: boolean;
  ports: Port[];
  stats?: NodeStats;
  preview?: PreviewView;
  running: boolean;
  /** A sample image is set, so a missing preview means the sample never reached this node. */
  hasSample: boolean;
}

export type PipelineFlowNode = Node<PipelineNodeData, "pipeline">;

function formatName(format: string | undefined) {
  return format ? (FORMAT_LABELS[format as ItemFormat] ?? format) : "";
}

function status(data: PipelineNodeData) {
  const { stats, preview, running } = data;
  if (stats?.failed) return { variant: "error", label: `${stats.failed} failed` } as const;
  if (running) return { variant: "accent", label: "Running", pulse: true } as const;
  if (preview?.status === "failed") return { variant: "error", label: "Sample failed" } as const;
  if (preview?.status === "skipped") return { variant: "warning", label: "Sample skips this node" } as const;
  if (stats && stats.processed + stats.cached > 0) return { variant: "success", label: "Done" } as const;
  return null;
}

/** A fact laid over the corner of a node's image. */
function ImageFact({ children }: { children: string }) {
  return (
    <span className="bg-popover/85 min-w-0 rounded-sm px-1.5">
      <Text type="supporting" color="primary" hasTabularNumbers maxLines={1}>
        {children}
      </Text>
    </span>
  );
}

/** A line in place of the image, when the sample gave this node none. */
function PreviewNote({ children }: { children: string }) {
  return (
    <span className="block px-3 pb-3">
      <Text type="supporting" maxLines={2}>
        {children}
      </Text>
    </span>
  );
}

/** The sample image after this node: the largest thing on the node, shown whole whatever its shape. */
function Preview({ data }: { data: PipelineNodeData }) {
  const { preview } = data;
  if (!preview) return data.hasSample ? <PreviewNote>The sample does not reach this node.</PreviewNote> : null;
  if (preview.status === "skipped") return <PreviewNote>The sample skips this node.</PreviewNote>;
  if (preview.status === "failed") return <PreviewNote>{preview.error ?? "The sample failed here."}</PreviewNote>;
  const format = formatName(preview.format);
  const facts =
    preview.width && preview.height ? `${format} · ${preview.width} × ${preview.height}` : format || "No preview";
  if (!preview.thumbnail) {
    return <PreviewNote>{preview.size === undefined ? facts : `${facts} · ${formatBytes(preview.size)}`}</PreviewNote>;
  }
  return (
    <span className="bg-muted relative flex h-36 items-center justify-center">
      <img
        src={preview.thumbnail}
        alt={`Sample after ${data.label}`}
        className="max-h-full max-w-full object-contain"
        draggable={false}
      />
      <span className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1.5">
        <ImageFact>{facts}</ImageFact>
        {preview.size !== undefined ? <ImageFact>{formatBytes(preview.size)}</ImageFact> : null}
      </span>
    </span>
  );
}

/** Counts that tick up during a run, the time the node took and, after it, its share. */
function RunLine({ stats, activity }: { stats: NodeStats; activity: NodeActivity }) {
  const { share } = activity;
  const time = [
    stats.ms > 0 ? formatDuration(stats.ms) : null,
    share !== null && share > 0 ? `${Math.max(1, Math.round(share * 100))}% of time` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <VStack gap={1}>
      <HStack gap={2} hAlign="between">
        <Text type="supporting" hasTabularNumbers maxLines={1}>
          <TickingCount value={activity.running ? activity.done : stats.processed + stats.cached} />
          {" done"}
          {stats.skipped ? ` · ${formatCount(stats.skipped)} skipped` : ""}
          {stats.failed ? ` · ${formatCount(stats.failed)} failed` : ""}
        </Text>
        {time ? (
          <Text type="supporting" hasTabularNumbers maxLines={1}>
            {time}
          </Text>
        ) : null}
      </HStack>
      {share !== null && share > 0 ? <TimeShareBar share={share} /> : null}
    </VStack>
  );
}

/** Handles wear their node's colour, as the connections between them do. */
const HANDLE_TONES: Record<Tone, string> = {
  blue: "border-blue-vivid!",
  green: "border-green-vivid!",
  purple: "border-purple-vivid!",
  teal: "border-teal-vivid!",
  orange: "border-orange-vivid!",
  pink: "border-pink-vivid!",
  gray: "border-gray-vivid!",
};

export function PipelineNodeView({ id, data, selected }: NodeProps<PipelineFlowNode>) {
  const icon = iconOf(data.type);
  const tone = toneOf(data.category);
  const activity = useNodeActivity(id);
  const dot = status(data);
  const single = data.ports.length === 1;
  const handle = `z-10 size-3! border-2! bg-card! ${HANDLE_TONES[tone]}`;
  // Level with the name rather than the middle, so a row of nodes stays joined by straight
  // connections whatever each one shows below.
  const level = `${handle} top-8!`;
  return (
    <Card
      className={`overflow-visible! ${selected ? "outline-blue-ring outline-2 outline-offset-2" : ""}`}
      padding={0}
      width={NODE_WIDTH}
      elevation={selected ? "med" : "low"}
    >
      {data.hasInput ? <Handle type="target" position={Position.Left} className={level} /> : null}
      <span className={`flex flex-col overflow-hidden ${single ? "rounded-lg" : "rounded-t-lg"}`}>
        <HStack gap={2} vAlign="center" padding={3}>
          {icon ? <IconTile icon={icon} tone={tone} size="sm" /> : null}
          <span className="min-w-0 flex-1">
            <VStack gap={0}>
              <Text type="label" weight="semibold" maxLines={1}>
                {data.label}
              </Text>
              {data.summary ? (
                <Text type="supporting" maxLines={1}>
                  {data.summary}
                </Text>
              ) : null}
            </VStack>
          </span>
          {activity.running ? (
            <ProgressRing progress={activity.progress} label={`${Math.round(activity.progress * 100)}% through`} />
          ) : dot ? (
            <StatusDot variant={dot.variant} label={dot.label} tooltip={dot.label} isPulsing={"pulse" in dot} />
          ) : null}
        </HStack>
        <Preview data={data} />
        {data.stats ? (
          <span className="block px-3 py-2">
            <RunLine stats={data.stats} activity={activity} />
          </span>
        ) : null}
      </span>
      {single ? (
        <Handle type="source" position={Position.Right} id={data.ports[0].id} className={level} />
      ) : (
        <VStack gap={0} paddingBlock={1}>
          {data.ports.map((port) => (
            <HStack key={port.id} paddingInline={3} paddingBlock={1} hAlign="end">
              <span className="relative block w-full text-end">
                <Text type="supporting" maxLines={1}>
                  {port.label}
                </Text>
                <Handle type="source" position={Position.Right} id={port.id} className={`-right-3! ${handle}`} />
              </span>
            </HStack>
          ))}
        </VStack>
      )}
    </Card>
  );
}
