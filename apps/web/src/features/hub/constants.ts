import { HUB_PIPELINE_SORTS } from "@hexlode/api-contract/client";

/** Pipelines per page of the Hub list; "Load more" asks for the next page. */
export const HUB_PAGE_SIZE = 20;

/** How long the Hub waits after the last key press before it searches. */
export const HUB_SEARCH_DEBOUNCE_MS = 300;

export const HUB_SORTS = HUB_PIPELINE_SORTS;

export const HUB_SORT_LABELS: Record<(typeof HUB_SORTS)[number], string> = {
  recent: "Recent",
  stars: "Most starred",
};

export const HUB_VISIBILITY_LABELS = {
  public: "Public",
  unlisted: "Unlisted",
} as const;

export const HUB_VISIBILITY_DESCRIPTIONS = {
  public: "Listed in the Hub and found by search.",
  unlisted: "Opens only for people who have the link.",
} as const;
