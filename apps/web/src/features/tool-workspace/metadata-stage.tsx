import { List, ListItem } from "@astryxdesign/core/List";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";

import type { SourceItem } from "@hexlode/core/engine";
import type { StripOptions } from "@hexlode/core/images";
import { metadataEntries, type MetadataEntry } from "#/features/tool-workspace/metadata-entries";
import { useMetadata } from "#/features/tool-workspace/use-stage-images";

function summary(entries: MetadataEntry[]) {
  const removed = entries.filter((entry) => !entry.kept).length;
  if (entries.length === 0) return "No metadata found in this image, so there is nothing to remove.";
  if (removed === 0) return "Nothing here is removed with this setting.";
  return `${removed} of ${entries.length} removed with this setting.`;
}

/** The image beside what its file holds, each entry marked as removed or kept by the settings. */
export function MetadataStage({ source, url, options }: { source: SourceItem; url?: string; options: StripOptions }) {
  const metadata = useMetadata(source);
  const entries = metadata ? metadataEntries(metadata, options) : [];
  return (
    <div className="bg-muted flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="min-h-0 min-w-0 flex-1 basis-0 p-4 sm:p-6">
        {url ? (
          <img src={url} alt={source.meta.name} draggable={false} className="h-full w-full object-contain" />
        ) : null}
      </div>
      <div className="border-border bg-card max-h-3/5 overflow-y-auto border-t p-4 lg:max-h-none lg:w-96 lg:border-t-0 lg:border-l">
        <VStack gap={3}>
          <Text type="label" weight="semibold">
            What this file holds
          </Text>
          <Text type="supporting">
            {metadata === undefined
              ? "Reading the file…"
              : metadata === null
                ? "The metadata of this file could not be read."
                : summary(entries)}
          </Text>
          {entries.length > 0 ? (
            <List density="compact" hasDividers>
              {entries.map((entry) => (
                <ListItem
                  key={entry.id}
                  label={entry.label}
                  description={entry.value}
                  endContent={
                    <Token
                      size="sm"
                      label={entry.kept ? "Kept" : "Removed"}
                      color={entry.kept ? "default" : "orange"}
                    />
                  }
                />
              ))}
            </List>
          ) : null}
        </VStack>
      </div>
    </div>
  );
}
