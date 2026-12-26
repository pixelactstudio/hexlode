import { Button } from "@astryxdesign/core/Button";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Link } from "@astryxdesign/core/Link";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";

import { type NamedPipeline, pipelineFileName } from "@hexlode/format";

import { downloadPipelineFile } from "#/features/pipeline-tools/use-share-pipeline";
import { dropEmbedSnippet, dropImportSnippet } from "#/features/studio/embed-snippet";
import { useEmbedPipeline } from "#/features/studio/use-embed-pipeline";
import { track } from "#/features/usage/usage";

/** The ways to put a pipeline on a website with Drop: a file, an import, or its code. */
export function EmbedDialog({
  isOpen,
  onOpenChange,
  named,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  named: NamedPipeline;
}) {
  const copy = useEmbedPipeline();
  const fileName = pipelineFileName(named.name);
  const copied = () =>
    track("pipeline_link", { action: "embed", result: "ok", nodeCount: named.pipeline.nodes.length });
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={640}>
      <DialogHeader
        title="Embed on a website"
        subtitle="Drop processes images on each visitor’s device, before your form uploads them."
        onOpenChange={onOpenChange}
      />
      <VStack gap={6} padding={4}>
        <VStack gap={2}>
          <Heading level={3}>A file on your website</Heading>
          <Text type="supporting">Put the file among your site’s public files.</Text>
          <CodeBlock
            code={dropEmbedSnippet(`/${fileName}`)}
            language="html"
            size="sm"
            width="100%"
            isWrapped
            hasCopyButton
            onCopy={copied}
          />
          <HStack>
            <Button label={`Download ${fileName}`} size="sm" onClick={() => downloadPipelineFile(named)} />
          </HStack>
        </VStack>
        <VStack gap={2}>
          <Heading level={3}>Imported by your code</Heading>
          <Text type="supporting">For sites with a bundler. A wrong path fails the build.</Text>
          <CodeBlock
            code={dropImportSnippet(fileName)}
            language="javascript"
            size="sm"
            width="100%"
            isWrapped
            hasCopyButton
            onCopy={copied}
          />
          <HStack>
            <Button
              label={`Download ${fileName}.json`}
              size="sm"
              onClick={() => downloadPipelineFile(named, ".json")}
            />
          </HStack>
        </VStack>
        <VStack gap={2}>
          <Heading level={3}>Without a file</Heading>
          <Text type="supporting">The pipeline code is the whole pipeline as text, with no link’s length limit.</Text>
          <HStack gap={2} wrap="wrap">
            <Button
              label="Copy pipeline code"
              size="sm"
              variant="primary"
              onClick={() => void copy(named, (code) => code, "Pipeline code copied.")}
            />
            <Button
              label="Copy snippet"
              size="sm"
              onClick={() =>
                void copy(named, dropEmbedSnippet, "Snippet copied. Paste it into a form on your website.")
              }
            />
          </HStack>
        </VStack>
        <Link href="/docs/sdk" target="_blank">
          Read the SDK docs
        </Link>
      </VStack>
    </Dialog>
  );
}
