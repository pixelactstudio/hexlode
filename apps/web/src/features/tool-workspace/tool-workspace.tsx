import { Heading, Text } from "@astryxdesign/core/Text";
import { Spinner } from "@astryxdesign/core/Spinner";
import { type ReactNode, useState } from "react";

import type { Pipeline } from "@hexlode/format";
import { FileDrop } from "#/features/runs/file-drop";
import type { RunController, RunControllerState, Surface } from "#/features/runs/run-controller";
import { isWaiting, type ResultRow, resultRows } from "#/features/runs/run-results";
import { Filmstrip, RefusedFiles } from "#/features/tool-workspace/filmstrip";
import { RunSection } from "#/features/tool-workspace/run-section";
import { stagePlan } from "#/features/tool-workspace/stage-plan";
import { ToolStage } from "#/features/tool-workspace/tool-stage";
import { useImageIntake } from "#/features/tool-workspace/use-image-intake";

/**
 * How the last run went for each image. Images that went into a file together have no result of
 * their own, so only those that failed are listed.
 */
function resultsByKey(state: RunControllerState, outputNodeId: string, hasPages: boolean) {
  if (state.stats.status === "idle") return new Map<string, ResultRow>();
  const files = state.stats.deliveries[outputNodeId]?.files ?? [];
  const isCombined = hasPages || files.some((file) => file.source === undefined);
  const rows = resultRows(state).filter((row) => !isCombined || row.status === "failed" || isWaiting(state, row.id));
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * A tool page's body: the images on a stage with the tool's changes shown live, a filmstrip under
 * it, and the settings with the run button beside it. On a phone they follow each other, with the
 * run button always at the bottom of the screen. `children` are the tool's settings.
 */
export function ToolWorkspace({
  controller,
  state,
  pipeline,
  outputNodeId,
  surface,
  runLabel,
  countRun,
  blockedReason,
  children,
}: {
  controller: RunController;
  state: RunControllerState;
  pipeline: Pipeline;
  outputNodeId: string;
  surface: Exclude<Surface, "studio">;
  runLabel: string;
  /** For a saved pipeline: counts this run and returns how many times it has run. */
  countRun?: () => number | undefined;
  /** What still has to be set before the tool can run. */
  blockedReason?: string | null;
  children: ReactNode;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const isDragging = useImageIntake(controller);
  const { sources, stats } = state;
  const selected = sources.find((source) => source.key === chosen) ?? sources[0];
  const hasPages = stagePlan(pipeline, outputNodeId).kind === "pdf";
  const rows = resultsByKey(state, outputNodeId, hasPages);
  const isReading = state.preparing && state.files.length > 0;

  let stage: ReactNode;
  if (selected) {
    stage = (
      <>
        <ToolStage
          source={selected}
          count={sources.length}
          pipeline={pipeline}
          outputNodeId={outputNodeId}
          delivery={stats.deliveries[outputNodeId]}
          result={rows.get(selected.key)}
          places={stats.sources[selected.key]?.files?.[outputNodeId]}
          blockedReason={blockedReason}
        />
        <Filmstrip
          controller={controller}
          state={state}
          rows={rows}
          selectedKey={selected.key}
          onSelect={setChosen}
          outputNodeId={outputNodeId}
          surface={surface}
          hasPages={hasPages}
        />
      </>
    );
  } else if (isReading) {
    stage = (
      <div className="flex min-h-72 flex-1 items-center justify-center">
        <Spinner size="lg" shade="subtle" aria-label="Reading the images" />
      </div>
    );
  } else {
    stage = (
      <div className="flex min-h-72 flex-1 flex-col gap-3 p-4">
        <FileDrop size="fill" onFiles={(files) => void controller.addFiles(files)} />
        <RefusedFiles controller={controller} state={state} />
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-4 lg:grid lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_380px] lg:grid-rows-[minmax(0,1fr)]">
      <section
        aria-label="Preview"
        className="border-border bg-card relative flex min-w-0 flex-col overflow-hidden rounded-lg border lg:min-h-0"
      >
        {stage}
        {isDragging && selected ? (
          <div className="border-accent bg-card/90 pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded border-2 border-dashed">
            <Text type="large" weight="semibold">
              Drop to add images
            </Text>
          </div>
        ) : null}
      </section>
      {/* On a phone this box is gone, so the run button sticks to the screen, not to the settings. */}
      <div className="lg:border-border lg:bg-card contents lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden lg:rounded-lg lg:border">
        <section
          aria-label="Settings"
          className="border-border bg-card flex flex-col gap-5 rounded-lg border p-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:rounded-none lg:border-0"
        >
          <Heading level={2}>Settings</Heading>
          {children}
        </section>
        <div className="border-border bg-card sticky bottom-0 z-20 -mx-4 border-t p-4 sm:mx-0 lg:static lg:p-5">
          <RunSection
            controller={controller}
            state={state}
            outputNodeId={outputNodeId}
            surface={surface}
            countRun={countRun}
            blockedReason={blockedReason}
            runLabel={runLabel}
          />
        </div>
      </div>
    </div>
  );
}
