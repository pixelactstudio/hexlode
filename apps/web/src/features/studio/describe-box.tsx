import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Popover } from "@astryxdesign/core/Popover";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { WandSparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { COMPOSE_PROMPT_MAX_LENGTH } from "@hexlode/api-contract/client";
import type { NodeRegistry } from "@hexlode/core/engine";
import { PipelineFileError } from "@hexlode/format";

import { useApi, useApiConnection } from "#/features/api/api-context";
import { analyticsErrorCode, toApiError } from "#/features/api/errors";
import { useRefreshSession, useSession } from "#/features/api/session";
import {
  type DescribeFailure,
  describeFailure,
  describeRequestPipeline,
  openComposed,
} from "#/features/studio/describe";
import type { StudioStore } from "#/features/studio/studio-store";
import { track } from "#/features/usage/usage";

type Phase =
  | { kind: "idle" }
  | { kind: "composing" }
  | { kind: "done"; summary: string; isNew: boolean }
  | { kind: "failed"; failure: DescribeFailure };

const FAILURE_TITLES: Record<DescribeFailure["kind"], string> = {
  signed_out: "Sign in first",
  quota: "No prompts left today",
  unavailable: "Describe is unavailable",
  invalid: "Cannot describe this pipeline",
  failed: "Nothing composed",
  cancelled: "Cancelled",
};

const PLACEHOLDER = "Resize to 1600 pixels on the longest edge, convert to WebP and zip them";

function SignIn({ onClose }: { onClose: () => void }) {
  return (
    <VStack gap={3}>
      <Text type="body">Sign in to describe a pipeline in words. Your pipeline stays open here.</Text>
      <HStack gap={2} hAlign="end">
        <Button label="Cancel" variant="ghost" size="sm" onClick={onClose} />
        <Button label="Sign in" variant="primary" size="sm" href="/account" target="_blank" />
      </HStack>
    </VStack>
  );
}

function DescribePanel({
  phase,
  prompt,
  isCanvasEmpty,
  onPromptChange,
  onCompose,
  onCancel,
  onUndo,
  onReset,
  onClose,
}: {
  phase: Phase;
  prompt: string;
  isCanvasEmpty: boolean;
  onPromptChange: (prompt: string) => void;
  onCompose: () => void;
  onCancel: () => void;
  onUndo: () => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const session = useSession();

  if (phase.kind === "composing") {
    return (
      <VStack gap={3}>
        <ProgressBar label="Composing" isLabelHidden isIndeterminate />
        <Text type="body">Composing the pipeline. This can take up to two minutes.</Text>
        <HStack gap={2} hAlign="end">
          <Button label="Cancel" variant="secondary" size="sm" onClick={onCancel} />
        </HStack>
      </VStack>
    );
  }
  if (phase.kind === "done") {
    return (
      <VStack gap={3}>
        <Banner
          status="success"
          title={phase.isNew ? "Pipeline composed" : "Pipeline changed"}
          description={phase.summary}
        />
        <Text type="supporting" color="secondary">
          Check the settings before you run it. Undo brings back the previous pipeline.
        </Text>
        <HStack gap={2} hAlign="end">
          <Button label="Undo" variant="ghost" size="sm" onClick={onUndo} />
          <Button label="Describe more" variant="secondary" size="sm" onClick={onReset} />
          <Button label="Done" variant="primary" size="sm" onClick={onClose} />
        </HStack>
      </VStack>
    );
  }
  if (session.isPending) {
    return (
      <VStack gap={3}>
        <Skeleton width="100%" height={96} />
        <Skeleton width="40%" height={32} index={1} />
      </VStack>
    );
  }
  if (session.isError) {
    return (
      <Banner status="error" title="Could not check your account" description={toApiError(session.error).message} />
    );
  }
  if (!session.data || (phase.kind === "failed" && phase.failure.kind === "signed_out")) {
    return <SignIn onClose={onClose} />;
  }

  const trimmed = prompt.trim();
  return (
    <VStack gap={3}>
      {phase.kind === "failed" ? (
        <Banner
          status={phase.failure.kind === "quota" || phase.failure.kind === "unavailable" ? "warning" : "error"}
          title={FAILURE_TITLES[phase.failure.kind]}
          description={phase.failure.message}
        />
      ) : null}
      <TextArea
        label="Describe the job"
        description={
          isCanvasEmpty
            ? "A new pipeline is composed from your words."
            : "The pipeline on the canvas is changed as you describe. Undo brings it back."
        }
        value={prompt}
        onChange={(next) => onPromptChange(next.slice(0, COMPOSE_PROMPT_MAX_LENGTH))}
        maxLength={COMPOSE_PROMPT_MAX_LENGTH}
        placeholder={PLACEHOLDER}
        rows={4}
        hasAutoFocus
      />
      <Text type="supporting" color="secondary">
        Sends your words and the pipeline to the server, never your images.
      </Text>
      <HStack gap={2} hAlign="end">
        <Button label="Cancel" variant="ghost" size="sm" onClick={onClose} />
        <Button label="Compose" variant="primary" size="sm" isDisabled={trimmed.length === 0} onClick={onCompose} />
      </HStack>
    </VStack>
  );
}

function Describe({
  store,
  registry,
  isDisabled,
  onComposed,
}: {
  store: StudioStore;
  registry: NodeRegistry;
  isDisabled: boolean;
  onComposed: () => void;
}) {
  const { client } = useApiConnection();
  const refreshSession = useRefreshSession();
  const [isOpen, setIsOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [isCanvasEmpty, setIsCanvasEmpty] = useState(true);
  const request = useRef<AbortController | null>(null);
  /** Whether a run is going, read when an answer arrives, which can be minutes after asking. */
  const running = useRef(isDisabled);

  useEffect(() => {
    running.current = isDisabled;
  }, [isDisabled]);

  // Leaving the Studio cancels a request still waiting.
  useEffect(() => {
    const pending = request;
    return () => pending.current?.abort();
  }, []);

  const open = (next: boolean) => {
    if (next) {
      setIsCanvasEmpty(store.getState().pipeline.nodes.length === 0);
      if (phase.kind === "done") setPhase({ kind: "idle" });
    }
    setIsOpen(next);
  };

  const compose = async () => {
    const named = store.named();
    const currentNodeCount = named.pipeline.nodes.length;
    const sent = describeRequestPipeline(named);
    if (!sent.ok) {
      setPhase({ kind: "failed", failure: sent.failure });
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    const startedAt = performance.now();
    const durationMs = () => Math.round(performance.now() - startedAt);
    setPhase({ kind: "composing" });
    try {
      const answer = await client.compose({ prompt, pipeline: sent.pipeline }, controller.signal);
      const composed = openComposed(answer, registry);
      if (running.current) {
        setPhase({
          kind: "failed",
          failure: {
            kind: "failed",
            message:
              "A run started while the pipeline was being composed, so the canvas was left as it is. Describe it again once the run ends.",
          },
        });
        track("pipeline_composed", {
          result: "error",
          currentNodeCount,
          nodeCount: composed.pipeline.nodes.length,
          durationMs: durationMs(),
          errorCode: "run_started",
        });
        return;
      }
      store.replacePipeline({
        pipeline: composed.pipeline,
        tool: composed.tool,
        // A new pipeline takes the composed name; a changed one keeps its own.
        name: sent.pipeline ? undefined : composed.name,
      });
      setIsCanvasEmpty(composed.pipeline.nodes.length === 0);
      setPhase({ kind: "done", summary: answer.summary, isNew: sent.pipeline === undefined });
      setPrompt("");
      onComposed();
      track("pipeline_composed", {
        result: "ok",
        currentNodeCount,
        nodeCount: composed.pipeline.nodes.length,
        durationMs: durationMs(),
      });
    } catch (reason) {
      const failure = describeFailure(reason);
      if (failure.kind === "signed_out") void refreshSession();
      setPhase(failure.kind === "cancelled" ? { kind: "idle" } : { kind: "failed", failure });
      track("pipeline_composed", {
        result: failure.kind === "cancelled" ? "cancelled" : "error",
        currentNodeCount,
        nodeCount: 0,
        durationMs: durationMs(),
        ...(failure.kind === "cancelled"
          ? {}
          : {
              errorCode: reason instanceof PipelineFileError ? "invalid_answer" : analyticsErrorCode(reason),
            }),
      });
    } finally {
      if (request.current === controller) request.current = null;
    }
  };

  const composing = phase.kind === "composing";
  return (
    <Popover
      content={
        <DescribePanel
          phase={phase}
          prompt={prompt}
          isCanvasEmpty={isCanvasEmpty}
          onPromptChange={setPrompt}
          onCompose={() => void compose()}
          onCancel={() => request.current?.abort()}
          onUndo={() => {
            store.undo();
            setPhase({ kind: "idle" });
            setIsCanvasEmpty(store.getState().pipeline.nodes.length === 0);
          }}
          onReset={() => setPhase({ kind: "idle" })}
          onClose={() => setIsOpen(false)}
        />
      }
      label="Describe"
      placement="below"
      alignment="start"
      width={380}
      isOpen={isOpen}
      onOpenChange={open}
    >
      <Button
        label={composing ? "Composing…" : "Describe"}
        tooltip="Describe the job in words and compose a pipeline"
        icon={<Icon icon={WandSparkles} size="sm" />}
        variant="ghost"
        size="sm"
        isDisabled={isDisabled && !composing}
      />
    </Popover>
  );
}

/**
 * Describe, in the Studio's header: a description in words becomes a pipeline, composed by the
 * API, or changes the pipeline on the canvas. One undo brings back what was there. Hidden when
 * the app has no API.
 */
export function DescribeBox(props: {
  store: StudioStore;
  registry: NodeRegistry;
  /** True while a run is going: the pipeline cannot change then. */
  isDisabled: boolean;
  /** Called after a composed pipeline replaced the canvas, to fit it into view. */
  onComposed: () => void;
}) {
  const api = useApi();
  if (!api) return null;
  return <Describe {...props} />;
}
