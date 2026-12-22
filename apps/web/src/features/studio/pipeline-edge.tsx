import { Badge } from "@astryxdesign/core/Badge";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack } from "@astryxdesign/core/Stack";
import { BaseEdge, type Edge, EdgeLabelRenderer, type EdgeProps, getBezierPath, useReactFlow } from "@xyflow/react";
import { X } from "lucide-react";
import { useId } from "react";

import type { ConnectionCheck } from "@hexlode/core/engine";
import { FORMAT_LABELS } from "@hexlode/format";
import type { Tone } from "#/features/app-shell/icon-tile";
import type { ConnectionStats } from "#/features/runs/run-stats";
import { FlowDots } from "#/features/studio/run-visuals";
import { formatRate } from "#/features/studio/run-watch";
import { useConnectionFlow } from "#/features/studio/run-watch-context";
import { formatBytes, formatCount } from "#/lib/format";

export interface PipelineEdgeData extends Record<string, unknown> {
  check?: ConnectionCheck;
  stats?: ConnectionStats;
  running: boolean;
  /** The colours of the nodes at each end; the connection runs from one to the other. */
  from: Tone;
  to: Tone;
}

export type PipelineFlowEdge = Edge<PipelineEdgeData, "pipeline">;

function formatsLabel(stats: ConnectionStats) {
  const names = stats.formats.map((format) => FORMAT_LABELS[format]);
  return names.length > 2 ? `${names.length} formats` : names.join(", ");
}

export function PipelineEdgeView(props: EdgeProps<PipelineFlowEdge>) {
  const { data, selected } = props;
  const flow = useReactFlow();
  const gradient = useId();
  // Only the connections items pass through move, at the pace they pass.
  const passing = useConnectionFlow(props.id);
  const [path, labelX, labelY] = getBezierPath(props);
  const refused = data?.check?.status === "refused";
  const stats = data?.stats;
  const saved = stats && stats.sourceBytes > stats.bytes ? stats.sourceBytes - stats.bytes : 0;
  const parts: string[] = [];
  if (refused) parts.push("Refused");
  else if (data?.check?.status === "narrows") parts.push(data.check.label);
  // Between nodes placed close together, the label keeps to the count so it fits.
  const roomy = Math.abs(props.targetX - props.sourceX) + Math.abs(props.targetY - props.sourceY) > 200;
  if (stats) {
    parts.push(
      stats.formats.length <= 2 && roomy
        ? `${formatCount(stats.items)} ${formatsLabel(stats)}`
        : formatCount(stats.items),
    );
    if (saved > 0 && roomy) parts.push(`−${formatBytes(saved)}`);
  }
  if (passing.active && passing.rate > 0 && roomy) parts.push(formatRate(passing.rate));
  // A short connection's label would cover its moving dots; the nodes show the counts meanwhile.
  const labelled = parts.length > 0 && (roomy || !passing.active || refused);
  const live = selected || passing.active;
  const variant = refused ? "error" : data?.check?.status === "narrows" ? "info" : "neutral";
  return (
    <>
      <defs>
        {/* In canvas units: a box-relative gradient vanishes on a perfectly level connection. */}
        <linearGradient
          id={gradient}
          gradientUnits="userSpaceOnUse"
          x1={props.sourceX}
          y1={props.sourceY}
          x2={props.targetX}
          y2={props.targetY}
        >
          <stop offset="0%" stopColor={`var(--color-icon-${data?.from ?? "gray"})`} />
          <stop offset="100%" stopColor={`var(--color-icon-${data?.to ?? "gray"})`} />
        </linearGradient>
      </defs>
      <BaseEdge
        id={props.id}
        path={path}
        interactionWidth={24}
        style={{
          stroke: refused ? "var(--color-error)" : `url(#${gradient})`,
          strokeOpacity: live || refused ? 1 : 0.55,
        }}
        className={[
          // React Flow's dashes would move every connection while the run goes; dots show it.
          "[animation:none]! [stroke-dasharray:none]!",
          live ? "[stroke-width:3]!" : "[stroke-width:2]!",
        ].join(" ")}
      />
      {passing.active ? <FlowDots path={path} rate={passing.rate} /> : null}
      {labelled || selected ? (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan pointer-events-auto absolute"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            <HStack gap={1} vAlign="center">
              {labelled ? (
                // Badges are see-through in dark mode; this keeps the connection from showing in it.
                <span className="bg-body flex rounded-full">
                  <Badge label={parts.join(" · ")} variant={variant} />
                </span>
              ) : null}
              {selected && !data?.running ? (
                <IconButton
                  label="Delete connection"
                  tooltip="Delete connection"
                  icon={<X size={14} />}
                  size="sm"
                  variant="secondary"
                  onClick={() => void flow.deleteElements({ edges: [{ id: props.id }] })}
                />
              ) : null}
            </HStack>
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
