import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Grid } from "@astryxdesign/core/Grid";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { pixel, proportional, Table } from "@astryxdesign/core/Table";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Download, SquareSplitHorizontal, Trash2, X } from "lucide-react";

import { IconTile } from "#/features/app-shell/icon-tile";
import { describeTypes, pinnableSettings, type PipelineNode, type PipelineTool } from "@hexlode/format";
import type { NodeRegistry } from "@hexlode/core/engine";
import { FORMAT_NAMES } from "@hexlode/core/images";
import { FileDrop } from "#/features/runs/file-drop";
import { downloadDelivery, type RunControllerState } from "#/features/runs/run-controller";
import type { NodeStats } from "#/features/runs/run-stats";
import { SourceList, SourceSummary } from "#/features/runs/source-list";
import { NODE_TYPES_WITH_SETTINGS, NodeSettings } from "#/features/studio/node-settings";
import { iconOf, toneOf } from "#/features/studio/node-ui";
import { PinSettings } from "#/features/studio/pin-settings";
import { renamedNote } from "#/features/studio/results-view";
import type { PreviewState, PreviewView, StudioSession } from "#/features/studio/studio-session";
import { track } from "#/features/usage/usage";
import { formatBytes, formatChange, formatCount, formatDuration } from "#/lib/format";

/** A part of the inspector: its name when it needs one, then its content, above a divider. */
function Section({ title, end, children }: { title?: string; end?: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="border-border block border-b last:border-b-0">
      <VStack gap={3} padding={4}>
        {title ? (
          <HStack gap={2} vAlign="center" hAlign="between">
            <Text type="label" weight="semibold">
              {title}
            </Text>
            {end}
          </HStack>
        ) : null}
        {children}
      </VStack>
    </span>
  );
}

/** One number over its name, in a tinted tile. */
function Stat({ value, label, tone }: { value: string; label: string; tone?: "error" }) {
  return (
    <span className="bg-muted block rounded-lg px-3 py-2">
      <VStack gap={0}>
        <span className={tone === "error" ? "text-red-vivid" : "text-primary"}>
          <Text type="large" color="inherit" hasTabularNumbers>
            {value}
          </Text>
        </span>
        <Text type="supporting">{label}</Text>
      </VStack>
    </span>
  );
}

/** The size change as "−42%", coloured green when smaller and orange when larger. */
function sizeChange(before: number, after: number) {
  if (before <= 0) return null;
  return {
    text: formatChange(before, after),
    tone: after < before ? "text-green-vivid" : after > before ? "text-orange-vivid" : "text-secondary",
  };
}

function RunStats({ stats }: { stats: NodeStats }) {
  const done = stats.processed + stats.cached;
  const change = sizeChange(stats.bytesIn, stats.bytesOut);
  const extra = [
    stats.cached > 0 ? `${formatCount(stats.cached)} from the step cache` : null,
    stats.warnings > 0 ? `${formatCount(stats.warnings)} warning${stats.warnings === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return (
    <VStack gap={3}>
      <Grid columns={3} gap={2}>
        <Stat value={formatCount(done)} label="Done" />
        <Stat value={formatCount(stats.skipped)} label="Skipped" />
        <Stat value={formatCount(stats.failed)} label="Failed" tone={stats.failed > 0 ? "error" : undefined} />
      </Grid>
      {/* Raw pixels, such as a crop's, have no encoded size to compare. */}
      {stats.bytesOut > 0 ? (
        <HStack gap={2} vAlign="center" hAlign="between" wrap="wrap">
          <Text type="body" hasTabularNumbers>
            {stats.bytesIn > 0
              ? `${formatBytes(stats.bytesIn)} → ${formatBytes(stats.bytesOut)}`
              : `${formatBytes(stats.bytesOut)} passed on`}
          </Text>
          {change ? (
            <span className={change.tone}>
              <Text type="supporting" color="inherit" hasTabularNumbers>
                {change.text}
              </Text>
            </span>
          ) : null}
        </HStack>
      ) : null}
      {extra.length > 0 ? <Text type="supporting">{extra.join(" · ")}</Text> : null}
    </VStack>
  );
}

function FilesPanel({ session, run }: { session: StudioSession; run: RunControllerState }) {
  const { accepts } = run;
  return (
    <VStack gap={4}>
      <FileDrop
        onFiles={(files) => void session.runs.addFiles(files)}
        isDisabled={run.running}
        description="Or drop them on the canvas"
        size="md"
      />
      <Text type="supporting">
        {accepts.size > 0
          ? `This pipeline takes ${describeTypes(accepts)}.`
          : "Connect Files to another node to choose what it takes."}
      </Text>
      <SourceSummary controller={session.runs} state={run} />
      <SourceList controller={session.runs} state={run} />
    </VStack>
  );
}

/** Why the sample did not get through this node, and the warnings it raised. */
function SampleNotes({ preview }: { preview: PreviewView }) {
  if (preview.status !== "skipped" && preview.status !== "failed" && !preview.warnings.length) {
    return null;
  }
  return (
    <Section title="On the sample">
      {preview.status === "skipped" ? (
        <Text type="supporting">The sample image does not enter this node, so it skips this branch.</Text>
      ) : null}
      {preview.status === "failed" ? (
        <Banner status="error" title="The sample failed here" description={preview.error} />
      ) : null}
      {preview.warnings.map((warning) => (
        <Banner key={warning} status="warning" title={warning} />
      ))}
    </Section>
  );
}

interface RecordRow extends Record<string, unknown> {
  id: string;
  name: string;
}

function RecordsTable({
  records,
  columns,
}: {
  records: RecordRow[];
  columns: { key: string; header: string; format?: (value: unknown) => string }[];
}) {
  return (
    <Table<RecordRow>
      data={records}
      idKey="id"
      density="compact"
      textOverflow="truncate"
      columns={[
        { key: "name", header: "File", width: proportional(2) },
        ...columns.map((column) => ({
          key: column.key,
          header: column.header,
          width: pixel(96),
          renderCell: (row: RecordRow) => (
            <Text type="body" hasTabularNumbers maxLines={1}>
              {row[column.key] === null || row[column.key] === undefined
                ? "—"
                : column.format
                  ? column.format(row[column.key])
                  : String(row[column.key])}
            </Text>
          ),
        })),
      ]}
    />
  );
}

export function NodeInspector({
  session,
  registry,
  node,
  run,
  previews,
  tool,
  onClose,
}: {
  session: StudioSession;
  registry: NodeRegistry;
  node: PipelineNode;
  run: RunControllerState;
  previews: PreviewState;
  /** The pipeline's tool, for the pins beside the node's settings. */
  tool: PipelineTool | undefined;
  onClose: () => void;
}) {
  const definition = registry.get(node.type);
  if (!definition) return null;
  let settings: Record<string, unknown> = {};
  try {
    settings = definition.parseSettings(node.settings);
  } catch {
    settings = definition.defaults;
  }
  const stats = run.stats.status === "idle" ? undefined : run.stats.nodes[node.id];
  const preview = previews.nodes[node.id];
  const records = (run.stats.records[node.id] ?? []).map((record, index) => ({
    id: `${index}`,
    name: record.name,
    ...record.fields,
  }));
  const delivery = run.stats.deliveries[node.id];
  const icon = iconOf(node.type);
  const hasSettings = NODE_TYPES_WITH_SETTINGS.has(node.type);
  const pinned = tool?.pinned.filter((pin) => pin.node === node.id).length ?? 0;

  return (
    <span className="flex h-full min-h-0 flex-col">
      <span className="border-border block shrink-0 border-b px-4 py-3">
        <VStack gap={2}>
          <HStack gap={2} vAlign="center" hAlign="between">
            <HStack gap={2} vAlign="center">
              {icon ? <IconTile icon={icon} tone={toneOf(definition.category)} size="sm" /> : null}
              <Heading level={3}>{definition.label}</Heading>
            </HStack>
            <HStack gap={1} vAlign="center">
              {definition.hasInput ? (
                <IconButton
                  label="Delete node"
                  tooltip="Delete node"
                  icon={<Trash2 size={16} />}
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    session.store.removeNodes([node.id]);
                    track("node_removed", { nodeType: node.type, method: "inspector" });
                  }}
                  isDisabled={run.running}
                />
              ) : null}
              <IconButton
                label="Close"
                tooltip="Close"
                icon={<X size={16} />}
                size="sm"
                variant="ghost"
                onClick={onClose}
              />
            </HStack>
          </HStack>
          <Text type="supporting">{definition.description}</Text>
        </VStack>
      </span>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {node.type === "files" ? (
          <Section title="Images">
            <FilesPanel session={session} run={run} />
          </Section>
        ) : hasSettings ? (
          <Section>
            <NodeSettings
              definition={definition}
              settings={settings}
              onChange={(changes) => session.store.updateSettings(node.id, changes)}
              isDisabled={run.running}
            />
          </Section>
        ) : null}
        {node.type === "files" || pinnableSettings(registry, node).length === 0 ? null : (
          <Section>
            <Collapsible
              defaultIsOpen={false}
              trigger={
                <Text type="label" color="secondary">
                  {pinned > 0 ? `Pin to tool page · ${formatCount(pinned)} pinned` : "Pin to tool page"}
                </Text>
              }
            >
              <VStack gap={0} paddingBlock={2}>
                <PinSettings
                  store={session.store}
                  registry={registry}
                  node={node}
                  tool={tool}
                  isDisabled={run.running}
                />
              </VStack>
            </Collapsible>
          </Section>
        )}
        {preview && node.type !== "files" ? <SampleNotes preview={preview} /> : null}
        {node.type === "compare" ? (
          <Section title="Before and after">
            <Text type="supporting">
              The Viewer below the canvas sets the sample after this node against the sample as it entered the pipeline.
              Press C to compare at any node.
            </Text>
            <span className="block">
              <Button
                label="Compare in the Viewer"
                size="sm"
                icon={<Icon icon={SquareSplitHorizontal} size="sm" />}
                onClick={() => {
                  session.viewer.setAgainst("sample");
                  session.viewer.setMode("compare");
                  session.viewer.setOpen(true);
                }}
              />
            </span>
          </Section>
        ) : null}
        {delivery ? (
          <Section title="Delivery">
            <HStack gap={3} vAlign="center" hAlign="between">
              <Text type="body" hasTabularNumbers>
                {`${formatCount(delivery.files.length)} file${delivery.files.length === 1 ? "" : "s"} · ${formatBytes(delivery.bytes)}`}
              </Text>
              {delivery.archive ? (
                <Button
                  label="Download ZIP"
                  variant="primary"
                  size="sm"
                  icon={<Icon icon={Download} size="sm" />}
                  onClick={() => downloadDelivery(delivery, "studio")}
                />
              ) : (
                <Text type="supporting">{`Saved to the folder you chose. ${renamedNote(delivery)}`.trim()}</Text>
              )}
            </HStack>
          </Section>
        ) : null}
        {stats ? (
          <Section
            title="Last run"
            end={
              stats.ms > 0 ? (
                <Text type="supporting" hasTabularNumbers>
                  {formatDuration(stats.ms)}
                </Text>
              ) : undefined
            }
          >
            <RunStats stats={stats} />
          </Section>
        ) : null}
        {node.type === "inspect" && records.length > 0 ? (
          <Section title="Items">
            <RecordsTable
              records={records}
              columns={[
                { key: "format", header: "Format" },
                { key: "width", header: "Width" },
                { key: "height", header: "Height" },
                { key: "size", header: "Size", format: (value) => formatBytes(Number(value)) },
                { key: "camera", header: "Camera" },
                { key: "dateTaken", header: "Taken" },
                { key: "location", header: "Location" },
                { key: "copyright", header: "Copyright" },
              ]}
            />
          </Section>
        ) : null}
        {node.type === "deduplicate" && records.length > 0 ? (
          <Section title="Duplicates">
            <RecordsTable records={records} columns={[{ key: "duplicateOf", header: "Same as" }]} />
          </Section>
        ) : null}
        {node.type === "best-format" && records.length > 0 ? (
          <Section title="Sizes">
            <RecordsTable
              records={records}
              columns={[
                { key: "format", header: "Kept" },
                ...["original", "webp", "avif", "jpeg", "jxl", "png"]
                  .filter((key) => records.some((record) => key in record))
                  .map((key) => ({
                    key,
                    header: key === "original" ? "Original" : FORMAT_NAMES[key as keyof typeof FORMAT_NAMES],
                    format: (value: unknown) => formatBytes(Number(value)),
                  })),
              ]}
            />
          </Section>
        ) : null}
        {node.type === "compare" && records.length > 0 ? (
          <Section title="Size difference">
            <RecordsTable
              records={records}
              columns={[
                {
                  key: "sourceSize",
                  header: "Before",
                  format: (value) => formatBytes(Number(value)),
                },
                { key: "size", header: "After", format: (value) => formatBytes(Number(value)) },
                { key: "savedPercent", header: "Saved", format: (value) => `${value}%` },
              ]}
            />
          </Section>
        ) : null}
      </div>
    </span>
  );
}
