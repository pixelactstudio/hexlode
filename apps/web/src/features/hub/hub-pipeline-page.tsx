import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { useNavigate } from "@tanstack/react-router";
import { GitFork, Star } from "lucide-react";
import { motion } from "motion/react";
import { useMemo, useState } from "react";

import type { HubPipeline } from "@hexlode/api-contract/client";

import { toApiError } from "#/features/api/errors";
import { useSession } from "#/features/api/session";
import { PageColumn } from "#/features/app-shell/page-column";
import { fromHubPipelineFile } from "#/features/hub/hub-pipeline-file";
import { HubSteps } from "#/features/hub/hub-steps";
import { useForkPipeline, useHubPipeline, useStarPipeline } from "#/features/hub/queries";
import { productRegistry } from "@hexlode/core/nodes";
import { openInStudio } from "#/features/pipeline-tools/open-in-studio";
import { PipelineFileError, PipelineLinkTooLong, pipelineLinkPayload } from "@hexlode/format";
import type { NamedPipeline } from "@hexlode/format";
import { track } from "#/features/usage/usage";

type Opened = { status: "ready"; named: NamedPipeline } | { status: "failed"; message: string };

/** The Hub pipeline as one the app can run, or why it cannot. */
function useOpened(pipeline: HubPipeline): Opened {
  return useMemo(() => {
    try {
      return { status: "ready", named: fromHubPipelineFile(pipeline.pipeline, productRegistry) };
    } catch (reason) {
      const message =
        reason instanceof PipelineFileError ? reason.message : "This pipeline cannot run in this version of Hexlode.";
      return { status: "failed", message };
    }
  }, [pipeline.pipeline]);
}

/** Star, fork, or a way to sign in for both. */
function MemberActions({ pipeline, onError }: { pipeline: HubPipeline; onError: (message: string | null) => void }) {
  const navigate = useNavigate();
  const session = useSession();
  const star = useStarPipeline(pipeline);
  const fork = useForkPipeline(pipeline);
  if (session.isPending) return null;
  if (!session.data) {
    return <Button label="Sign in to star or fork" variant="ghost" href="/account" />;
  }
  return (
    <>
      <Button
        label={pipeline.starredByMe ? "Unstar" : "Star"}
        variant="ghost"
        icon={<Icon icon={Star} size="sm" />}
        isLoading={star.isPending}
        onClick={() => {
          onError(null);
          star.mutate(!pipeline.starredByMe, { onError: (reason) => onError(toApiError(reason).message) });
        }}
      />
      <Button
        label="Fork"
        variant="ghost"
        icon={<Icon icon={GitFork} size="sm" />}
        isLoading={fork.isPending}
        onClick={() => {
          onError(null);
          fork.mutate(undefined, {
            onSuccess: (forked) => void navigate({ to: "/hub/$slug", params: { slug: forked.slug } }),
            onError: (reason) => onError(toApiError(reason).message),
          });
        }}
      />
    </>
  );
}

function PipelineDetails({ pipeline }: { pipeline: HubPipeline }) {
  const navigate = useNavigate();
  const opened = useOpened(pipeline);
  const [actionError, setActionError] = useState<string | null>(null);
  const { nodeCount } = pipeline;

  const openAsTool = async (named: NamedPipeline) => {
    setActionError(null);
    try {
      const payload = await pipelineLinkPayload(named);
      track("hub_action", { action: "open_tool", result: "ok", nodeCount });
      await navigate({ to: "/tools/shared", hash: payload });
    } catch (reason) {
      const tooLong = reason instanceof PipelineLinkTooLong;
      setActionError(
        tooLong
          ? "This pipeline is too large to open as a tool. Open it in the Studio instead."
          : "The tool could not be opened.",
      );
      track("hub_action", {
        action: "open_tool",
        result: "error",
        nodeCount,
        errorCode: tooLong ? "too_long" : "unknown",
      });
    }
  };

  const openStudio = (named: NamedPipeline) => {
    openInStudio(named);
    track("hub_action", { action: "open_studio", result: "ok", nodeCount });
    void navigate({ to: "/studio", search: { pipeline: undefined } });
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
    >
      <VStack gap={8}>
        <VStack gap={3}>
          <Heading level={1}>{pipeline.title}</Heading>
          {pipeline.description ? (
            <Text type="body" color="secondary">
              {pipeline.description}
            </Text>
          ) : null}
          <HStack gap={3} vAlign="center" wrap="wrap">
            <Text type="supporting" color="secondary">
              by {pipeline.owner.name}
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {nodeCount} {nodeCount === 1 ? "node" : "nodes"}
            </Text>
            <HStack gap={1} vAlign="center">
              <Icon icon={Star} size="sm" color="secondary" />
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {pipeline.starCount}
              </Text>
            </HStack>
            {pipeline.isTool ? <Token label="Tool" size="sm" /> : null}
            {pipeline.visibility === "unlisted" ? <Token label="Unlisted" size="sm" /> : null}
            {pipeline.forkedFrom ? (
              <Button
                label="Forked from another pipeline"
                size="sm"
                variant="ghost"
                href={`/hub/${pipeline.forkedFrom}`}
              />
            ) : null}
          </HStack>
        </VStack>

        {opened.status === "failed" ? (
          <Banner status="warning" title="This pipeline cannot run here" description={opened.message} />
        ) : null}

        <HStack gap={2} vAlign="center" wrap="wrap">
          {opened.status === "ready" ? (
            <>
              <Button label="Open as a tool" variant="primary" clickAction={() => openAsTool(opened.named)} />
              <Button label="Open in the Studio" variant="secondary" onClick={() => openStudio(opened.named)} />
            </>
          ) : null}
          <MemberActions pipeline={pipeline} onError={setActionError} />
        </HStack>
        {actionError ? (
          <Text type="supporting" color="secondary">
            {actionError}
          </Text>
        ) : null}

        <Card padding={4}>
          <VStack gap={3}>
            <Text type="label" weight="semibold">
              Steps
            </Text>
            {opened.status === "ready" ? (
              <HubSteps pipeline={opened.named.pipeline} registry={productRegistry} />
            ) : (
              <Text type="supporting" color="secondary">
                The steps are shown once this version of Hexlode can read the pipeline.
              </Text>
            )}
          </VStack>
        </Card>
      </VStack>
    </motion.div>
  );
}

/**
 * A pipeline in the Hub at `/hub/<slug>`: what it does, its steps, and ways to run it as a tool,
 * open it in the Studio, star it or fork it. `initial` is what the server read for the first paint.
 */
export function HubPipelinePage({
  slug,
  initial,
  initialReadAt = 0,
}: {
  slug: string;
  initial: HubPipeline | null;
  /** When `initial` was read in the browser; 0 when the server read it. */
  initialReadAt?: number;
}) {
  const query = useHubPipeline(slug, initial, initialReadAt);
  if (query.isPending) {
    return (
      <PageColumn gap={6}>
        <Skeleton width="50%" height={32} />
        <Skeleton width="80%" height={16} index={1} />
        <Skeleton width="100%" height={160} index={2} />
      </PageColumn>
    );
  }
  if (query.isError) {
    const error = toApiError(query.error);
    const missing = error.status === 404;
    return (
      <PageColumn>
        <EmptyState
          title={missing ? "Pipeline not found" : "This pipeline could not be loaded"}
          description={missing ? "It may have been archived, or the link is incomplete." : error.message}
          actions={<Button label="Browse the Hub" variant="secondary" href="/hub" />}
        />
      </PageColumn>
    );
  }
  return (
    <PageColumn gap={8}>
      <PipelineDetails pipeline={query.data} />
    </PageColumn>
  );
}
