import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { RadioList, RadioListItem } from "@astryxdesign/core/RadioList";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useState } from "react";

import {
  HUB_PIPELINE_DESCRIPTION_MAX_LENGTH,
  HUB_PIPELINE_TITLE_MAX_LENGTH,
  type HubPipeline,
  type HubPipelineVisibility,
} from "@hexlode/api-contract/client";

import { useApi } from "#/features/api/api-context";
import { toApiError } from "#/features/api/errors";
import { useSession } from "#/features/api/session";
import { HUB_VISIBILITY_DESCRIPTIONS, HUB_VISIBILITY_LABELS } from "#/features/hub/constants";
import { usePublishPipeline } from "#/features/hub/queries";
import type { NamedPipeline } from "@hexlode/format";

function isVisibility(value: string): value is HubPipelineVisibility {
  return value === "public" || value === "unlisted";
}

/** The published pipeline's address, with a way to copy it and to open it. */
function PublishedLink({ published, onDone }: { published: HubPipeline; onDone: () => void }) {
  const url = `${window.location.origin}/hub/${published.slug}`;
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <VStack gap={4}>
      <Banner
        status="success"
        title={published.visibility === "public" ? "Published to the Hub" : "Published, unlisted"}
        description={
          published.visibility === "public"
            ? "Anyone can find it in the Hub and open it from this link."
            : "Only people with this link can open it."
        }
      />
      <TextInput label="Link" value={url} onChange={() => undefined} />
      {copied === false ? (
        <Text type="supporting" color="secondary">
          The browser did not allow copying. Select the link and copy it.
        </Text>
      ) : null}
      <HStack gap={2} hAlign="end" wrap="wrap">
        <Button label="Done" variant="ghost" onClick={onDone} />
        <Button label="Open" variant="secondary" href={`/hub/${published.slug}`} />
        <Button
          label={copied ? "Copied" : "Copy link"}
          variant="primary"
          clickAction={async () => {
            try {
              await navigator.clipboard.writeText(url);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        />
      </HStack>
    </VStack>
  );
}

function PublishForm({
  pipeline,
  onPublished,
  onCancel,
}: {
  pipeline: NamedPipeline;
  onPublished: (published: HubPipeline) => void;
  onCancel: () => void;
}) {
  const publish = usePublishPipeline();
  const [title, setTitle] = useState(pipeline.name.slice(0, HUB_PIPELINE_TITLE_MAX_LENGTH));
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<HubPipelineVisibility>("public");
  const trimmed = title.trim();
  return (
    <VStack gap={4}>
      <TextInput
        label="Title"
        value={title}
        onChange={(next) => setTitle(next.slice(0, HUB_PIPELINE_TITLE_MAX_LENGTH))}
        isRequired
        hasAutoFocus
      />
      <TextArea
        label="Description"
        description="What the pipeline does, in a sentence or two."
        value={description}
        onChange={(next) => setDescription(next.slice(0, HUB_PIPELINE_DESCRIPTION_MAX_LENGTH))}
        maxLength={HUB_PIPELINE_DESCRIPTION_MAX_LENGTH}
        isOptional
        rows={3}
      />
      <RadioList
        label="Visibility"
        value={visibility}
        onChange={(next) => {
          if (isVisibility(next)) setVisibility(next);
        }}
      >
        {(["public", "unlisted"] as const).map((value) => (
          <RadioListItem
            key={value}
            value={value}
            label={HUB_VISIBILITY_LABELS[value]}
            description={HUB_VISIBILITY_DESCRIPTIONS[value]}
          />
        ))}
      </RadioList>
      {publish.isError ? (
        <Banner status="error" title="Not published" description={toApiError(publish.error).message} />
      ) : null}
      <HStack gap={2} hAlign="end">
        <Button label="Cancel" variant="ghost" onClick={onCancel} />
        <Button
          label="Publish"
          variant="primary"
          isDisabled={!trimmed}
          isLoading={publish.isPending}
          onClick={() =>
            publish.mutate({ named: pipeline, title: trimmed, description, visibility }, { onSuccess: onPublished })
          }
        />
      </HStack>
    </VStack>
  );
}

function DialogBody({ pipeline, onOpenChange }: { pipeline: NamedPipeline; onOpenChange: (open: boolean) => void }) {
  const session = useSession();
  const [published, setPublished] = useState<HubPipeline | null>(null);
  if (published) return <PublishedLink published={published} onDone={() => onOpenChange(false)} />;
  if (session.isPending) {
    return (
      <VStack gap={3}>
        <Skeleton width="100%" height={32} />
        <Skeleton width="100%" height={72} index={1} />
      </VStack>
    );
  }
  if (session.isError) {
    return (
      <Banner status="error" title="Could not check your account" description={toApiError(session.error).message} />
    );
  }
  if (!session.data) {
    return (
      <VStack gap={4}>
        <Text type="body">Sign in to publish pipelines to the Hub. Your pipeline stays open here.</Text>
        <HStack gap={2} hAlign="end">
          <Button label="Cancel" variant="ghost" onClick={() => onOpenChange(false)} />
          <Button label="Sign in" variant="primary" href="/account" target="_blank" />
        </HStack>
      </VStack>
    );
  }
  return <PublishForm pipeline={pipeline} onPublished={setPublished} onCancel={() => onOpenChange(false)} />;
}

/**
 * Publishes a pipeline to the Hub: a title, a description and whether it is listed. Afterwards it
 * shows the pipeline's Hub link. Signed-out people get a link to sign in. Renders nothing when the
 * app has no API.
 */
export function PublishToHubDialog({
  isOpen,
  onOpenChange,
  pipeline,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  pipeline: NamedPipeline;
}) {
  const api = useApi();
  // A fresh form each time the dialog opens.
  const [openCount, setOpenCount] = useState(0);
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) setOpenCount(openCount + 1);
  }
  if (!api) return null;
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={480}>
      <DialogHeader title="Publish to the Hub" subtitle={pipeline.name} onOpenChange={onOpenChange} />
      <VStack gap={4} padding={4}>
        {isOpen ? <DialogBody key={openCount} pipeline={pipeline} onOpenChange={onOpenChange} /> : null}
      </VStack>
    </Dialog>
  );
}
