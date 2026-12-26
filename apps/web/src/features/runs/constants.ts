/** Records (Inspect, Compare) kept per node for the Studio. Older ones are dropped. */
export const MAX_RECORDS_PER_NODE = 500;
/** Errors and warnings kept per source item. */
export const MAX_MESSAGES_PER_SOURCE = 5;
/** Different warnings kept per run. */
export const MAX_RUN_WARNINGS = 10;
/** Run statistics reach the interface at most this often when animation frames stop. */
export const STATS_PUBLISH_MS = 100;
/** Items an item rate is measured over, so it follows changes within a second or two. */
export const RATE_WINDOW_ITEMS = 12;
