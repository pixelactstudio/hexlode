import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { Upload } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useRef, useState } from "react";

import type { HubNode } from "@hexlode/api-contract/client";

import { toApiError } from "#/features/api/errors";
import { MODULE_FILE_ACCEPT, NODE_SDK_README_URL } from "#/features/custom-nodes/constants";
import { useArchiveHubNode, useOwnHubNodes, useUploadHubNode } from "#/features/custom-nodes/queries";
import { shortHash } from "#/features/custom-nodes/registry";
import { moduleFileProblem, uploadErrorMessage } from "#/features/custom-nodes/upload";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function nodeDescription(node: HubNode) {
  const archived = node.archivedAt ? [`archived ${formatDate(node.archivedAt)}`] : [];
  return [node.version, shortHash(node.sha256), `published ${formatDate(node.createdAt)}`, ...archived].join(" · ");
}

/** A banner that grows into place and folds away. */
function Appearing({ id, children }: { id: string; children: ReactNode }) {
  return (
    <motion.div
      key={id}
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="overflow-hidden"
    >
      {children}
    </motion.div>
  );
}

/**
 * Custom nodes on the account page: publish a WebAssembly module to the Hub, checked for size
 * here and against the custom node ABI by the API, and the list of nodes this person published,
 * each of which they can archive after a confirmation.
 */
export function CustomNodesCard({ userId }: { userId: string }) {
  const nodes = useOwnHubNodes(userId);
  const upload = useUploadHubNode();
  const archive = useArchiveHubNode(userId);
  const [archiving, setArchiving] = useState<HubNode | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [published, setPublished] = useState<HubNode | null>(null);
  const items = nodes.data ?? [];
  const failure = upload.isError ? uploadErrorMessage(upload.error) : null;

  const send = (file: File) => {
    setPublished(null);
    upload.reset();
    const problem = moduleFileProblem(file);
    setRefused(problem);
    if (problem) return;
    upload.mutate(file, { onSuccess: setPublished });
  };

  return (
    <Card padding={5}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={2}>Custom nodes</Heading>
          <Text type="supporting" color="secondary">
            WebAssembly modules that turn one image into another. Published nodes appear in the Studio’s node library
            for everyone.
          </Text>
        </VStack>
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            label="Upload a .wasm module"
            variant="secondary"
            icon={<Icon icon={Upload} size="sm" />}
            isLoading={upload.isPending}
            onClick={() => input.current?.click()}
          />
          <Link href={NODE_SDK_README_URL} isExternalLink hasUnderline isStandalone>
            How to write a custom node
          </Link>
        </HStack>
        <input
          ref={input}
          type="file"
          hidden
          accept={MODULE_FILE_ACCEPT}
          aria-label="WebAssembly module"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) send(file);
            event.target.value = "";
          }}
        />
        <AnimatePresence initial={false}>
          {refused ? (
            <Appearing id="refused">
              <Banner
                status="error"
                title="Not uploaded"
                description={refused}
                isDismissable
                onDismiss={() => setRefused(null)}
              />
            </Appearing>
          ) : failure ? (
            <Appearing id="failure">
              <Banner
                status="error"
                title={failure.title}
                description={failure.description}
                isDismissable
                onDismiss={() => upload.reset()}
              />
            </Appearing>
          ) : published ? (
            <Appearing id={published.sha256}>
              <Banner
                status="success"
                title={`Published ${published.name} ${published.version}`}
                description="It is in the Studio’s node library now."
                isDismissable
                onDismiss={() => setPublished(null)}
              />
            </Appearing>
          ) : null}
        </AnimatePresence>
        {nodes.isPending ? (
          <VStack gap={2}>
            <Skeleton width="60%" height={14} />
            <Skeleton width="45%" height={14} index={1} />
          </VStack>
        ) : nodes.isError ? (
          <Banner
            status="error"
            title="Your custom nodes could not be loaded"
            description={toApiError(nodes.error).message}
          />
        ) : items.length === 0 ? (
          <EmptyState title="No custom nodes" description="Upload a module to publish your first one." isCompact />
        ) : (
          <List hasDividers>
            {items.map((node) => (
              <ListItem
                key={node.sha256}
                label={node.name}
                description={nodeDescription(node)}
                endContent={
                  node.archivedAt ? (
                    <Token label="Archived" size="sm" />
                  ) : (
                    <Button
                      label="Archive"
                      size="sm"
                      variant="ghost"
                      isLoading={archive.isPending && archive.variables === node.sha256}
                      onClick={() => setArchiving(node)}
                    />
                  )
                }
              />
            ))}
          </List>
        )}
        {archive.isError ? (
          <Text type="supporting" color="secondary">
            {toApiError(archive.error).message}
          </Text>
        ) : null}
      </VStack>
      <AlertDialog
        isOpen={archiving !== null}
        onOpenChange={(open) => {
          if (!open) setArchiving(null);
        }}
        title={`Archive “${archiving?.name ?? ""}”?`}
        description="It leaves the Hub’s list and the Studio’s node library. Pipelines that already use it keep working. This cannot be undone."
        actionLabel="Archive node"
        actionVariant="destructive"
        onAction={() => {
          if (archiving) archive.mutate(archiving.sha256);
          setArchiving(null);
        }}
      />
    </Card>
  );
}
