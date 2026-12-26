import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot, type StatusDotVariant } from "@astryxdesign/core/StatusDot";
import { Heading, Text } from "@astryxdesign/core/Text";
import { FolderInput, FolderOutput, Trash2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { productRegistry } from "@hexlode/core/nodes";

import { PageColumn } from "#/features/app-shell/page-column";
import { type Autopilot, createAutopilot } from "#/features/autopilot/autopilot";
import { MAX_RULES } from "#/features/autopilot/constants";
import { openRuleStore } from "#/features/autopilot/rule-store";
import { createFileRunner } from "#/features/autopilot/run-files";
import type { RuleStatus, RuleView } from "#/features/autopilot/types";
import { canPickFolder } from "#/features/image-input/folder";
import { pipelineStore } from "#/features/pipelines/storage";
import type { SavedPipeline } from "#/features/pipelines/types";
import { EngineGate } from "#/features/runs/engine-unavailable";
import { usePageView } from "#/features/usage/use-page-view";
import { localStore } from "#/lib/browser-storage";
import { useBrowserValue } from "#/lib/browser-value";
import { formatAge, formatCount } from "#/lib/format";

const NO_PIPELINES: SavedPipeline[] = [];

const STATUS: Record<RuleStatus, { label: string; variant: StatusDotVariant }> = {
  watching: { label: "Watching", variant: "success" },
  running: { label: "Running", variant: "accent" },
  paused: { label: "Paused", variant: "neutral" },
  "needs-permission": { label: "Needs permission", variant: "warning" },
  error: { label: "Stopped", variant: "error" },
};

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
}

/** A folder the user picks, or null when they cancel. */
async function pickFolder(mode: "read" | "readwrite") {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) return null;
  try {
    return await picker({ mode });
  } catch {
    return null;
  }
}

function plural(count: number, noun: string) {
  return `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
}

function lastRun(rule: RuleView) {
  if (rule.lastRunAt === null) return "No new files yet";
  const failed = rule.lastFailed > 0 ? `, ${formatCount(rule.lastFailed)} failed` : "";
  return `Last run ${formatAge(Date.now() - rule.lastRunAt)}: ${plural(rule.lastFiles, "file")}, ${plural(rule.lastWritten, "output")} saved${failed}`;
}

function AddRule({
  autopilot,
  pipelines,
  ruleCount,
}: {
  autopilot: Autopilot;
  pipelines: SavedPipeline[];
  ruleCount: number;
}) {
  const [pipelineId, setPipelineId] = useState(pipelines[0]?.id ?? "");
  const [source, setSource] = useState<FileSystemDirectoryHandle | null>(null);
  const [output, setOutput] = useState<FileSystemDirectoryHandle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chosen = pipelines.some((pipeline) => pipeline.id === pipelineId) ? pipelineId : (pipelines[0]?.id ?? "");
  if (pipelines.length === 0) {
    return (
      <Text type="supporting">
        Autopilot runs saved pipelines. <Link href="/studio">Save one in the Studio</Link> first.
      </Text>
    );
  }
  const full = ruleCount >= MAX_RULES;
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <HStack gap={2} vAlign="end" wrap="wrap">
          <Selector
            label="Pipeline"
            value={chosen}
            options={pipelines.map((pipeline) => ({ value: pipeline.id, label: pipeline.name }))}
            onChange={setPipelineId}
            width={240}
          />
          <Button
            label={source ? `From ${source.name}` : "Source folder"}
            icon={<Icon icon={FolderInput} size="sm" />}
            clickAction={async () => setSource((await pickFolder("read")) ?? source)}
          />
          <Button
            label={output ? `Into ${output.name}` : "Output folder"}
            icon={<Icon icon={FolderOutput} size="sm" />}
            clickAction={async () => setOutput((await pickFolder("readwrite")) ?? output)}
          />
          <Button
            label="Add rule"
            variant="primary"
            tooltip={full ? `Autopilot keeps up to ${MAX_RULES} rules.` : undefined}
            isDisabled={!chosen || !source || !output || full}
            clickAction={async () => {
              if (!source || !output) return;
              setError(null);
              try {
                await autopilot.add({ pipelineId: chosen, source, output });
                setSource(null);
                setOutput(null);
              } catch (reason) {
                setError(reason instanceof Error ? reason.message : "The rule could not be added.");
              }
            }}
          />
        </HStack>
        {error ? <Banner status="error" title={error} /> : null}
      </VStack>
    </Card>
  );
}

function RuleCard({ rule, pipelineName, autopilot }: { rule: RuleView; pipelineName: string; autopilot: Autopilot }) {
  const status = STATUS[rule.status];
  return (
    <Card padding={4}>
      <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
        <HStack gap={3} vAlign="start">
          <span className="block pt-1.5">
            <StatusDot variant={status.variant} label={status.label} isPulsing={rule.status === "running"} />
          </span>
          <VStack gap={0.5}>
            <Text type="body" weight="semibold" maxLines={1}>
              {pipelineName}
            </Text>
            <Text type="supporting" maxLines={1}>
              {`${status.label} · ${rule.source.name} → ${rule.output.name}`}
            </Text>
            <Text type="supporting" hasTabularNumbers>
              {lastRun(rule)}
            </Text>
            {rule.message ? (
              <span className={rule.status === "error" ? "text-red-vivid" : "text-secondary"}>
                <Text type="supporting" color="inherit">
                  {rule.message}
                </Text>
              </span>
            ) : null}
          </VStack>
        </HStack>
        <HStack gap={1} vAlign="center">
          {rule.status === "needs-permission" ? (
            <Button label="Allow folders" size="sm" variant="primary" clickAction={() => autopilot.allow(rule.id)} />
          ) : rule.paused ? (
            <Button label="Resume" size="sm" clickAction={() => autopilot.setPaused(rule.id, false)} />
          ) : (
            <Button label="Pause" size="sm" clickAction={() => autopilot.setPaused(rule.id, true)} />
          )}
          <IconButton
            label="Remove rule"
            tooltip="Remove rule"
            icon={<Trash2 size={16} />}
            size="sm"
            variant="ghost"
            clickAction={() => autopilot.remove(rule.id)}
          />
        </HStack>
      </HStack>
    </Card>
  );
}

function Rules({ autopilot, pipelines }: { autopilot: Autopilot; pipelines: SavedPipeline[] }) {
  const state = useSyncExternalStore(autopilot.subscribe, autopilot.getState, autopilot.getState);
  const reduceMotion = useReducedMotion();
  const names = new Map(pipelines.map((pipeline) => [pipeline.id, pipeline.name]));
  return (
    <VStack gap={4}>
      <AddRule autopilot={autopilot} pipelines={pipelines} ruleCount={state.rules.length} />
      <VStack gap={2}>
        <AnimatePresence initial={false}>
          {state.rules.map((rule) => (
            <motion.div
              key={rule.id}
              layout={!reduceMotion}
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
            >
              <RuleCard
                rule={rule}
                pipelineName={names.get(rule.pipelineId) ?? "Deleted pipeline"}
                autopilot={autopilot}
              />
            </motion.div>
          ))}
        </AnimatePresence>
      </VStack>
    </VStack>
  );
}

/** Opens the rule store and runs the rules while the page is open. */
function AutopilotClient() {
  const store = pipelineStore();
  const pipelines = useSyncExternalStore(store.subscribe, store.list, () => NO_PIPELINES);
  const [autopilot, setAutopilot] = useState<Autopilot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const runner = createFileRunner(productRegistry);
    let created: Autopilot | undefined;
    openRuleStore()
      .then((rules) => {
        if (!live) return;
        created = createAutopilot({
          store: rules,
          pipelineOf: (id) => pipelineStore().get(id),
          runFiles: (ruleId, pipeline, files, output) => runner.run(ruleId, pipeline, files, output),
        });
        setAutopilot(created);
        void created.start();
      })
      .catch(() => {
        if (live)
          setProblem(
            localStore()
              ? "This browser would not open the storage Autopilot keeps its rules in."
              : "This browser blocks storage, so Autopilot cannot keep its rules. Allow this site to store data, then reload.",
          );
      });
    return () => {
      live = false;
      created?.stop();
      runner.disposeAll();
    };
  }, []);
  if (problem) return <Banner status="error" title={problem} />;
  if (!autopilot) return null;
  return <Rules autopilot={autopilot} pipelines={pipelines} />;
}

/** `/autopilot`: rules that run a saved pipeline on new files in a folder while the tab is open. */
export function AutopilotPage() {
  usePageView({ page: "autopilot" });
  // Unknown (null) on the server and while hydrating; the browser's answer after that.
  const supported = useBrowserValue<boolean | null>(canPickFolder, null);
  return (
    <PageColumn gap={6}>
      <VStack gap={2}>
        <Heading level={1}>Autopilot</Heading>
        <Text type="body" color="secondary">
          Runs a saved pipeline on new or changed files in a folder while this tab is open, on this device without
          uploading them.
        </Text>
      </VStack>
      {supported === false ? (
        <EmptyState
          title="This browser cannot watch folders"
          description="Autopilot needs a browser that can open folders, such as Chrome or Edge on a computer."
          isCompact
        />
      ) : supported ? (
        <EngineGate>
          <AutopilotClient />
        </EngineGate>
      ) : null}
    </PageColumn>
  );
}
