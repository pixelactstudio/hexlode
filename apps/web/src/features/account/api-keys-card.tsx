import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";

import {
  API_KEY_MAX_PER_USER,
  API_KEY_NAME_MAX_LENGTH,
  type ApiKey,
  type CreatedApiKey,
} from "@hexlode/api-contract/client";

import { API_KEY_EXPIRY_CHOICES } from "#/features/account/constants";
import { useApiKeys, useCreateApiKey, useRevokeApiKey } from "#/features/account/queries";
import { toApiError } from "#/features/api/errors";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function keyDescription(key: ApiKey) {
  return [
    `${key.start}…`,
    `created ${formatDate(key.createdAt)}`,
    key.lastUsedAt ? `last used ${formatDate(key.lastUsedAt)}` : "never used",
    key.expiresAt ? `expires ${formatDate(key.expiresAt)}` : "no expiry",
  ].join(" · ");
}

/** The new key, once: the API keeps only its hash. */
function NewKey({ created, onDismiss }: { created: CreatedApiKey; onDismiss: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <Banner
      status="success"
      title={`Key “${created.key.name}” created`}
      description="Copy it now. It is shown only this once."
      isDismissable
      onDismiss={onDismiss}
      // Banner folds its content away by default; the key must show at once.
      defaultIsExpanded
    >
      <VStack gap={2} paddingBlock={2}>
        <TextInput label="API key" isLabelHidden value={created.plaintext} onChange={() => undefined} />
        <HStack gap={2} vAlign="center">
          <Button
            label={copied ? "Copied" : "Copy key"}
            size="sm"
            variant="secondary"
            clickAction={async () => {
              try {
                await navigator.clipboard.writeText(created.plaintext);
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          />
          {copied === false ? (
            <Text type="supporting" color="secondary">
              The browser did not allow copying. Select the key and copy it.
            </Text>
          ) : null}
        </HStack>
      </VStack>
    </Banner>
  );
}

function CreateKeyForm({ isFull, onCreated }: { isFull: boolean; onCreated: (created: CreatedApiKey) => void }) {
  const create = useCreateApiKey();
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState<string>("never");
  const trimmed = name.trim();
  const days = API_KEY_EXPIRY_CHOICES.find((choice) => choice.value === expiry)?.days ?? null;
  const submit = () => {
    if (!trimmed || isFull) return;
    create.mutate(
      { name: trimmed, expiresInDays: days },
      {
        onSuccess: (created) => {
          setName("");
          onCreated(created);
        },
      },
    );
  };
  return (
    <VStack gap={3}>
      <HStack gap={3} vAlign="end" wrap="wrap">
        <span className="min-w-0 flex-1 basis-56">
          <TextInput
            label="Key name"
            placeholder="Build server"
            value={name}
            onChange={(next) => setName(next.slice(0, API_KEY_NAME_MAX_LENGTH))}
            onEnter={submit}
            isDisabled={isFull}
          />
        </span>
        <SegmentedControl label="Expires" value={expiry} onChange={setExpiry} isDisabled={isFull}>
          {API_KEY_EXPIRY_CHOICES.map((choice) => (
            <SegmentedControlItem key={choice.value} value={choice.value} label={choice.label} />
          ))}
        </SegmentedControl>
        <Button
          label="Create key"
          variant="primary"
          isDisabled={!trimmed || isFull}
          isLoading={create.isPending}
          onClick={submit}
        />
      </HStack>
      {isFull ? (
        <Text type="supporting" color="secondary">
          You have {API_KEY_MAX_PER_USER} keys, the most an account can have. Revoke one to create another.
        </Text>
      ) : null}
      {create.isError ? (
        <Text type="supporting" color="secondary">
          {toApiError(create.error).message}
        </Text>
      ) : null}
    </VStack>
  );
}

/**
 * API keys for the command line and the runs API: the list, a form to create one that shows the
 * key once, and revoking with a confirmation.
 */
export function ApiKeysCard() {
  const keys = useApiKeys();
  const revoke = useRevokeApiKey();
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const items = keys.data?.items ?? [];

  return (
    <Card padding={5}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={2}>API keys</Heading>
          <Text type="supporting" color="secondary">
            For the hexlode command and the API. A key acts as you; keep it secret.
          </Text>
        </VStack>
        <AnimatePresence initial={false}>
          {created ? (
            <motion.div
              key={created.key.id}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="overflow-hidden"
            >
              <NewKey created={created} onDismiss={() => setCreated(null)} />
            </motion.div>
          ) : null}
        </AnimatePresence>
        <CreateKeyForm isFull={items.length >= API_KEY_MAX_PER_USER} onCreated={setCreated} />
        {keys.isPending ? (
          <VStack gap={2}>
            <Skeleton width="60%" height={14} />
            <Skeleton width="45%" height={14} index={1} />
          </VStack>
        ) : keys.isError ? (
          <Banner status="error" title="Your keys could not be loaded" description={toApiError(keys.error).message} />
        ) : items.length === 0 ? (
          <EmptyState title="No API keys" description="Create one to use the hexlode command." isCompact />
        ) : (
          <List hasDividers>
            {items.map((key) => (
              <ListItem
                key={key.id}
                label={key.name}
                description={keyDescription(key)}
                endContent={
                  <Button
                    label="Revoke"
                    size="sm"
                    variant="ghost"
                    isLoading={revoke.isPending && revoke.variables === key.id}
                    onClick={() => setRevoking(key)}
                  />
                }
              />
            ))}
          </List>
        )}
        {revoke.isError ? (
          <Text type="supporting" color="secondary">
            {toApiError(revoke.error).message}
          </Text>
        ) : null}
      </VStack>
      <AlertDialog
        isOpen={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={`Revoke “${revoking?.name ?? ""}”?`}
        description="Anything that uses this key stops working at once. This cannot be undone."
        actionLabel="Revoke key"
        actionVariant="destructive"
        onAction={() => {
          if (revoking) revoke.mutate(revoking.id);
          setRevoking(null);
        }}
      />
    </Card>
  );
}
