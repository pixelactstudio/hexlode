import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { Kbd } from "@astryxdesign/core/Kbd";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { FolderOpen, History, Plus, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { GIGABYTE, type NodeRegistry } from "@hexlode/core/engine";
import { MAX_PIPELINE_NAME_LENGTH } from "@hexlode/format";
import { IconTile } from "#/features/app-shell/icon-tile";
import { SAVE_NOTICE } from "#/features/pipelines/constants";
import type { RecoverableDraft } from "#/features/pipelines/draft";
import { availableTemplates } from "#/features/pipelines/templates";
import type { SavedPipeline, Template } from "#/features/pipelines/types";
import { engineRuntime } from "#/features/runs/engine-runtime";
import { MAX_STEP_CACHE_GIGABYTES, MIN_STEP_CACHE_GIGABYTES } from "#/features/settings/constants";
import { readSettings, writeSettings } from "#/features/settings/settings";
import { PipelineGraph } from "#/features/studio/pipeline-graph";
import { useNow } from "#/features/studio/use-now";
import { track } from "#/features/usage/usage";
import { localStore } from "#/lib/browser-storage";
import { formatAge, formatBytes } from "#/lib/format";

/** How long ago a recovered draft was changed, kept up to date while it is shown. */
function RecoveryAge({ updatedAt }: { updatedAt: number }) {
  const now = useNow();
  return <Text type="supporting">Unsaved changes from another tab, {formatAge(now - updatedAt)}</Text>;
}

/** A way to start without a template. */
function StartCard({
  label,
  detail,
  icon,
  onClick,
}: {
  label: string;
  detail: string;
  icon: typeof Plus;
  onClick: () => void;
}) {
  return (
    <ClickableCard label={label} onClick={onClick} padding={3}>
      <HStack gap={3} vAlign="center">
        <IconTile icon={icon} />
        <VStack gap={0.5}>
          <Text type="body" weight="medium">
            {label}
          </Text>
          <Text type="supporting">{detail}</Text>
        </VStack>
      </HStack>
    </ClickableCard>
  );
}

/** A template as a piece of the canvas, with its nodes, over its name and what it does. */
function TemplateCard({ template, onChoose }: { template: Template; onChoose: () => void }) {
  return (
    <ClickableCard label={template.name} onClick={onChoose} padding={0} className="group overflow-hidden">
      <div className="bg-surface border-border flex h-28 items-center justify-center border-b bg-[radial-gradient(var(--color-border)_1px,transparent_1px)] bg-size-[14px_14px]">
        <div className="transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none">
          <PipelineGraph pipeline={template.pipeline} />
        </div>
      </div>
      <VStack gap={1} padding={3}>
        <Text type="body" weight="semibold">
          {template.name}
        </Text>
        <Text type="supporting">{template.description}</Text>
      </VStack>
    </ClickableCard>
  );
}

export function TemplatePicker({
  isOpen,
  onOpenChange,
  registry,
  hasSaved,
  recovery,
  onRecover,
  onDiscardRecovery,
  onChoose,
  onImport,
  onOpenSaved,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  registry: NodeRegistry;
  /** The browser has saved pipelines to open. */
  hasSaved: boolean;
  /** Unsaved changes from another tab, possibly closed, to continue with. */
  recovery: RecoverableDraft | null;
  onRecover: (draft: RecoverableDraft) => void;
  onDiscardRecovery: () => void;
  onChoose: (template: Template) => void;
  onImport: () => void;
  onOpenSaved: () => void;
}) {
  const templates = availableTemplates(registry);
  const blank = templates.find((template) => template.id === "blank");
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={1000}>
      <DialogHeader
        title="Start a pipeline"
        subtitle="Begin with an empty canvas, or with a template you can change."
        onOpenChange={onOpenChange}
      />
      <div className="flex flex-col gap-6 p-4 pt-2">
        {recovery ? (
          <Card variant="muted" padding={3}>
            <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
              <HStack gap={3} vAlign="center">
                <Icon icon={History} size="md" color="secondary" />
                <VStack gap={0.5}>
                  <Text type="body">Continue “{recovery.name}”</Text>
                  <RecoveryAge updatedAt={recovery.updatedAt} />
                </VStack>
              </HStack>
              <HStack gap={1}>
                <Button label="Discard" variant="ghost" size="sm" onClick={onDiscardRecovery} />
                <Button label="Continue" size="sm" onClick={() => onRecover(recovery)} />
              </HStack>
            </HStack>
          </Card>
        ) : null}
        <div className="grid gap-3 sm:auto-cols-fr sm:grid-flow-col">
          {blank ? (
            <StartCard
              label="Blank canvas"
              detail="Files connected to Output"
              icon={Plus}
              onClick={() => onChoose(blank)}
            />
          ) : null}
          <StartCard label="Import a file" detail="Open a pipeline file" icon={Upload} onClick={onImport} />
          {hasSaved ? (
            <StartCard
              label="Open a saved pipeline"
              detail="Kept in this browser"
              icon={FolderOpen}
              onClick={onOpenSaved}
            />
          ) : null}
        </div>
        <section className="flex flex-col gap-3" aria-label="Templates">
          <Text type="label" color="secondary">
            Templates
          </Text>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {templates
              .filter((template) => template.id !== "blank")
              .map((template) => (
                <TemplateCard key={template.id} template={template} onChoose={() => onChoose(template)} />
              ))}
          </div>
        </section>
      </div>
    </Dialog>
  );
}

const GUIDE_STEPS = [
  ["Add images", "Drop images on the canvas, or select the Files node."],
  ["Connect steps", "Drag from the right edge of a node to the left edge of the next one."],
  ["Adjust", "Select a node to change its settings. Each node previews the first image."],
  ["Run", "Press Run. Every Output node collects its results into a ZIP."],
] as const;

const SHORTCUTS = [
  ["Add a node at the pointer", "tab"],
  ["Find a node", "mod+k"],
  ["Select all", "mod+a"],
  ["Move the selection", "left+right+up+down"],
  ["Duplicate the selection", "mod+d"],
  ["Delete the selection", "delete"],
  ["Tidy layout", "l"],
  ["Frame the selection or all", "f"],
  ["Show or hide the minimap", "m"],
  ["Undo", "mod+z"],
  ["Redo", "mod+shift+z"],
  ["Save", "mod+s"],
  ["Open or close the Viewer", "v"],
  ["Compare in the Viewer", "c"],
  ["Fit the image, or show it at 100%", "0"],
] as const;

/** How the Studio works, in four steps, and its shortcuts. */
export function StudioHelp() {
  return (
    <VStack gap={4} padding={4} width={340}>
      <VStack gap={3}>
        <Text type="label" weight="semibold">
          How the Studio works
        </Text>
        {GUIDE_STEPS.map(([title, description], index) => (
          <HStack key={title} gap={3} vAlign="start">
            <Text type="supporting" weight="semibold" hasTabularNumbers>
              {index + 1}
            </Text>
            <VStack gap={0.5}>
              <Text type="label">{title}</Text>
              <Text type="supporting">{description}</Text>
            </VStack>
          </HStack>
        ))}
      </VStack>
      <Divider />
      <VStack gap={2}>
        <Text type="label" weight="semibold">
          Shortcuts
        </Text>
        {SHORTCUTS.map(([action, keys]) => (
          <HStack key={action} gap={3} hAlign="between" vAlign="center">
            <Text type="supporting">{action}</Text>
            <Kbd keys={keys} />
          </HStack>
        ))}
        <Text type="supporting">
          Right-click a node, a connection or the canvas for more. Hold Shift to get the browser&apos;s own menu.
        </Text>
      </VStack>
    </VStack>
  );
}

export function SaveDialog({
  isOpen,
  onOpenChange,
  name,
  onSave,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  onSave: (name: string) => void;
}) {
  const [value, setValue] = useState(name);
  // Opening the dialog, or a new name while it is open, starts from the pipeline's name.
  const [shown, setShown] = useState({ isOpen, name });
  if (shown.isOpen !== isOpen || shown.name !== name) {
    setShown({ isOpen, name });
    if (isOpen) setValue(name);
  }
  const trimmed = value.trim();
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={440}>
      <DialogHeader title="Save pipeline" onOpenChange={onOpenChange} />
      <VStack gap={4} padding={4}>
        <TextInput
          label="Name"
          value={value}
          onChange={(next) => setValue(next.slice(0, MAX_PIPELINE_NAME_LENGTH))}
          hasAutoFocus
        />
        <Text type="supporting">{SAVE_NOTICE}</Text>
        <HStack gap={2} hAlign="end">
          <Button label="Cancel" variant="ghost" onClick={() => onOpenChange(false)} />
          <Button label="Save" variant="primary" isDisabled={!trimmed} onClick={() => onSave(trimmed)} />
        </HStack>
      </VStack>
    </Dialog>
  );
}

/** Asks before a save would drop what was saved since this tab opened the pipeline. */
export function SaveConflictDialog({
  isOpen,
  onOpenChange,
  onReplace,
  onCopy,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onReplace: () => void;
  onCopy: () => void;
}) {
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={440}>
      <DialogHeader title="Changed in another tab" onOpenChange={onOpenChange} />
      <VStack gap={4} padding={4}>
        <Text type="body">
          This pipeline was saved again after this tab opened it. Replacing it drops those changes.
        </Text>
        <HStack gap={2} hAlign="end">
          <Button label="Replace" variant="destructive" onClick={onReplace} />
          <Button label="Save as a copy" variant="primary" onClick={onCopy} />
        </HStack>
      </VStack>
    </Dialog>
  );
}

export function OpenDialog({
  isOpen,
  onOpenChange,
  pipelines,
  onOpen,
  onDelete,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  pipelines: SavedPipeline[];
  onOpen: (pipeline: SavedPipeline) => void;
  onDelete: (pipeline: SavedPipeline) => void;
}) {
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={520}>
      <DialogHeader
        title="Open a saved pipeline"
        subtitle="Pipelines saved in this browser."
        onOpenChange={onOpenChange}
      />
      <VStack padding={4}>
        {pipelines.length === 0 ? (
          <EmptyState
            title="No saved pipelines"
            description="Save a pipeline to find it here and on the home page."
            isCompact
          />
        ) : (
          <List hasDividers>
            {pipelines.map((pipeline) => (
              <ListItem
                key={pipeline.id}
                label={pipeline.name}
                description={`${pipeline.pipeline.nodes.length} nodes · saved ${new Date(pipeline.updatedAt).toLocaleString()}`}
                onClick={() => onOpen(pipeline)}
                endContent={<Button label="Delete" size="sm" variant="ghost" onClick={() => onDelete(pipeline)} />}
              />
            ))}
          </List>
        )}
      </VStack>
    </Dialog>
  );
}

export function SettingsDialog({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (open: boolean) => void }) {
  const [budget, setBudget] = useState(() => readSettings().stepCacheGigabytes);
  const [used, setUsed] = useState<number | null>(null);
  // Opening the dialog shows the saved limit again.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) setBudget(readSettings().stepCacheGigabytes);
  }
  useEffect(() => {
    if (!isOpen) return;
    void engineRuntime().then(({ index }) => setUsed(index?.usedBytes() ?? 0));
  }, [isOpen]);
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={480}>
      <DialogHeader title="Settings" onOpenChange={onOpenChange} />
      <VStack gap={4} padding={4}>
        {isOpen && !localStore() ? (
          <Banner
            status="warning"
            title="This browser blocks storage"
            description="Settings and pipelines cannot be saved, and there is no step cache."
          />
        ) : null}
        <Heading level={3}>Step cache</Heading>
        <Text type="supporting">
          The Studio keeps each node's last results so that changing one node runs only that node and the nodes after
          it. When the cache is full, the oldest results are deleted.
        </Text>
        <MetadataList>
          <MetadataListItem label="In use">{used === null ? "…" : formatBytes(used)}</MetadataListItem>
        </MetadataList>
        <NumberInput
          label="Size limit"
          units="GB"
          min={MIN_STEP_CACHE_GIGABYTES}
          max={MAX_STEP_CACHE_GIGABYTES}
          step={0.5}
          value={budget}
          onChange={setBudget}
        />
        <HStack gap={2} hAlign="between">
          <Button
            label="Clear the step cache"
            variant="destructive"
            clickAction={async () => {
              const { index } = await engineRuntime();
              await index?.clear();
              setUsed(0);
              track("step_cache_changed", { action: "clear" });
            }}
          />
          <Button
            label="Save"
            variant="primary"
            clickAction={async () => {
              const saved = writeSettings({ stepCacheGigabytes: budget });
              const { index } = await engineRuntime();
              await index?.setBudget(saved.stepCacheGigabytes * GIGABYTE);
              setUsed(index?.usedBytes() ?? 0);
              track("step_cache_changed", {
                action: "budget",
                budgetGigabytes: saved.stepCacheGigabytes,
              });
              onOpenChange(false);
            }}
          />
        </HStack>
      </VStack>
    </Dialog>
  );
}
