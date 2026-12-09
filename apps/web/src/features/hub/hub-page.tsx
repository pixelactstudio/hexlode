import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import { Search, Star } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";

import type { HubPipelineSummary } from "@hexlode/api-contract/client";

import { toApiError } from "#/features/api/errors";
import { PageColumn } from "#/features/app-shell/page-column";
import { HUB_SEARCH_DEBOUNCE_MS, HUB_SORT_LABELS, HUB_SORTS } from "#/features/hub/constants";
import { useHubPipelines } from "#/features/hub/queries";

type HubSort = (typeof HUB_SORTS)[number];

function isHubSort(value: string): value is HubSort {
  return (HUB_SORTS as readonly string[]).includes(value);
}

/** The value after the person stops typing for a moment. */
function useDebounced(value: string, delayMs: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function NodeCount({ count }: { count: number }) {
  return (
    <Text type="supporting" hasTabularNumbers>
      {count} {count === 1 ? "node" : "nodes"}
    </Text>
  );
}

function StarCount({ count }: { count: number }) {
  return (
    <HStack gap={1} vAlign="center">
      <Icon icon={Star} size="sm" color="secondary" />
      <Text type="supporting" hasTabularNumbers>
        {count}
      </Text>
    </HStack>
  );
}

/** One pipeline in the list: title, a line of description, who published it, its size and its stars. */
function HubListItem({ pipeline }: { pipeline: HubPipelineSummary }) {
  return (
    <ListItem
      label={pipeline.title}
      href={`/hub/${pipeline.slug}`}
      description={
        <VStack gap={1} paddingBlock={0.5}>
          {pipeline.description ? (
            <Text type="supporting" maxLines={2}>
              {pipeline.description}
            </Text>
          ) : null}
          <Text type="supporting" color="secondary">
            by {pipeline.owner.name}
          </Text>
        </VStack>
      }
      endContent={
        <HStack gap={2} vAlign="center">
          {pipeline.isTool ? <Token label="Tool" size="sm" /> : null}
          <NodeCount count={pipeline.nodeCount} />
          <StarCount count={pipeline.starCount} />
        </HStack>
      }
    />
  );
}

function LoadingRows() {
  return (
    <VStack gap={3} paddingBlock={2}>
      {[0, 1, 2, 3].map((index) => (
        <VStack key={index} gap={1.5}>
          <Skeleton width="40%" height={16} index={index} />
          <Skeleton width="70%" height={12} index={index} />
        </VStack>
      ))}
    </VStack>
  );
}

/**
 * The Hub: public pipelines with search, newest or most starred first, a page at a time. Each opens
 * at `/hub/<slug>`, where it can be run as a tool, opened in the Studio, starred or forked.
 */
export function HubPage() {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<HubSort>("recent");
  const search = useDebounced(query, HUB_SEARCH_DEBOUNCE_MS);
  const pipelines = useHubPipelines({ q: search, sort });
  const items = pipelines.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <PageColumn gap={6} paddingBlock={10}>
      <VStack gap={2}>
        <Heading level={1}>Hub</Heading>
        <Text type="body" color="secondary">
          Pipelines people have published. Open one as a tool, or in the Studio to change it.
        </Text>
      </VStack>
      <HStack gap={3} vAlign="end" wrap="wrap">
        <span className="min-w-0 flex-1 basis-64">
          <TextInput
            label="Search the Hub"
            isLabelHidden
            placeholder="Search pipelines"
            startIcon={Search}
            value={query}
            hasClear
            onChange={setQuery}
          />
        </span>
        <SegmentedControl
          label="Sort"
          value={sort}
          onChange={(value) => {
            if (isHubSort(value)) setSort(value);
          }}
        >
          {HUB_SORTS.map((value) => (
            <SegmentedControlItem key={value} value={value} label={HUB_SORT_LABELS[value]} />
          ))}
        </SegmentedControl>
      </HStack>

      {pipelines.isPending ? (
        <LoadingRows />
      ) : pipelines.isError && items.length === 0 ? (
        <Banner
          status="error"
          title="The Hub could not be loaded"
          description={toApiError(pipelines.error).message}
          endContent={<Button label="Try again" size="sm" variant="ghost" onClick={() => void pipelines.refetch()} />}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={search ? "No pipelines match" : "No pipelines yet"}
          description={
            search
              ? "Try other words, or clear the search."
              : "Publish a pipeline from the Studio and it shows up here."
          }
          isCompact
        />
      ) : (
        <motion.div
          key={`${sort}:${search}`}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          <VStack gap={4}>
            <List hasDividers>
              {items.map((pipeline) => (
                <HubListItem key={pipeline.id} pipeline={pipeline} />
              ))}
            </List>
            {pipelines.isFetchNextPageError ? (
              <Text type="supporting" color="secondary">
                {toApiError(pipelines.error).message}
              </Text>
            ) : null}
            {pipelines.hasNextPage ? (
              <HStack hAlign="center">
                <Button
                  label="Load more"
                  variant="secondary"
                  isLoading={pipelines.isFetchingNextPage}
                  onClick={() => void pipelines.fetchNextPage()}
                />
              </HStack>
            ) : null}
          </VStack>
        </motion.div>
      )}
    </PageColumn>
  );
}
