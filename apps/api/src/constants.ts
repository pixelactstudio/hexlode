import { HUB_NODE_UPLOAD_MAX_BYTES, PIPELINE_FILE_MAX_BYTES } from "@hexlode/api-contract/constants";
import { RUN_BODY_MAX_BYTES } from "@hexlode/api-contract/runs/runs.constants";

export const MAX_WEB_ORIGINS = 10;

/** Fixed windows for the request limits. */
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_PER_MINUTE = 1_000_000;
/** Expired windows are deleted this often. */
export const RATE_LIMIT_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/** JSON bodies carry at most a pipeline file plus its title and description. */
export const JSON_BODY_MAX_BYTES = PIPELINE_FILE_MAX_BYTES + 16 * 1024;
/** Custom node uploads are the one larger body. */
export const UPLOAD_BODY_MAX_BYTES = HUB_NODE_UPLOAD_MAX_BYTES;
/** Bun drops anything larger before the app sees it. */
export const SERVER_MAX_REQUEST_BODY_BYTES = UPLOAD_BODY_MAX_BYTES;
/** A server run's images and pipeline file. Bun takes bodies this large only while runs are enabled. */
export const RUNS_BODY_MAX_BYTES = RUN_BODY_MAX_BYTES;

/** Slugs are the title in kebab-case plus a random suffix, so titles need not be unique. */
export const SLUG_TITLE_MAX_LENGTH = 48;
export const SLUG_SUFFIX_LENGTH = 6;
export const SLUG_SUFFIX_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
export const SLUG_CREATE_ATTEMPTS = 3;

/** Content-addressed modules never change, so caches may keep them for a year. */
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/**
 * Server runs (ADR 0024). The limits callers see live in `@hexlode/api-contract/runs/runs.constants`;
 * these size the work one API process takes on.
 */
/** Runs one process works on at once. Each blocks a thread of the libuv pool, which has four. */
export const RUNS_MAX_CONCURRENT = 2;
/** Runs one caller may have in progress at once, across the process. */
export const RUNS_MAX_CONCURRENT_PER_CALLER = 1;
/** Worker threads of one run. */
export const RUN_JOBS = 2;
/** The memory budget of one run's decoded pixels; the engine runs fewer images at once to stay in it. */
export const RUN_MEMORY_BYTES = 1024 * 1024 * 1024;
/** The window of the hourly run limit, which shares the `rate_limit` table with the request limits. */
export const RUNS_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
/** What a caller is told to wait when every run slot is taken. */
export const RUNS_BUSY_RETRY_AFTER_SECONDS = 15;
/** Expired rate limit windows older than the longest window are deleted. */
export const RATE_LIMIT_LONGEST_WINDOW_MS = Math.max(RATE_LIMIT_WINDOW_MS, RUNS_RATE_LIMIT_WINDOW_MS);

export const API_KEY_HEADER = "x-api-key";
export const REQUEST_ID_HEADER = "x-request-id";
export const SHUTDOWN_GRACE_MS = 10_000;
