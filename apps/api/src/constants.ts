import { HUB_NODE_UPLOAD_MAX_BYTES, PIPELINE_FILE_MAX_BYTES } from "@hexlode/api-contract/constants";
import { RUN_BODY_MAX_BYTES } from "@hexlode/api-contract/runs/runs.constants";

export const MAX_WEB_ORIGINS = 10;

/** Fixed windows for the request limits. */
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_PER_MINUTE = 1_000_000;
/** Expired windows are deleted this often. */
export const RATE_LIMIT_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
/** Daily quotas count in the same table as the rate limits, under keys with this prefix. */
export const QUOTA_KEY_PREFIX = "quota:";
/** Daily quota windows start at midnight UTC. */
export const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Say it: compose prompts each user may send per day, across their session and API keys. */
export const COMPOSE_PROMPTS_PER_USER_PER_DAY = 30;
/**
 * Models `COMPOSE_MODEL` may name: each supports structured outputs, effort and server-side refusal
 * fallbacks, which every compose request uses.
 */
export const COMPOSE_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"] as const;
export const DEFAULT_COMPOSE_MODEL = "claude-opus-5-5";
/** How hard the model thinks before it answers. Composing is planning, not a long task. */
export const COMPOSE_EFFORT = "medium";
/** Answers per prompt: the first, and one more with the reasons the first was refused. */
export const COMPOSE_MAX_ATTEMPTS = 2;
/** Output tokens per answer, thinking included. A pipeline of 60 nodes fits well within it. */
export const COMPOSE_MAX_TOKENS = 16_000;
/** One model call, and the SDK's own retries of it after a 429, 5xx or dropped connection. */
export const COMPOSE_ATTEMPT_TIMEOUT_MS = 70_000;
export const COMPOSE_SDK_MAX_RETRIES = 1;
/** Everything one compose request may take, whatever the attempts and retries. */
export const COMPOSE_DEADLINE_MS = 150_000;
/** Reasons an answer was refused that go back to the model, each cut to a sentence. */
export const COMPOSE_MAX_FEEDBACK_ERRORS = 12;
export const COMPOSE_FEEDBACK_ERROR_MAX_LENGTH = 240;
/** A node's settings as the model writes them: a JSON object in a string. */
export const COMPOSE_SETTINGS_MAX_LENGTH = 8 * 1024;
/** Where the composer places nodes it adds, in canvas units. */
export const COMPOSE_LAYOUT_COLUMN_WIDTH = 280;
export const COMPOSE_LAYOUT_ROW_HEIGHT = 160;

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
/** 60 random bits: an unlisted pipeline's link is all that keeps it from strangers. */
export const UNLISTED_SLUG_SUFFIX_LENGTH = 12;
export const SLUG_SUFFIX_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
export const SLUG_CREATE_ATTEMPTS = 3;

/**
 * Custom node uploads. Each upload runs the module's code on a worker thread, so a process checks
 * only a few at once. The daily and storage limits callers see live in `@hexlode/api-contract`.
 */
export const HUB_NODE_MAX_CONCURRENT_INSPECTIONS = 2;
/** What an uploader is told to wait when every check is taken; a check lasts at most 5 seconds. */
export const HUB_NODE_BUSY_RETRY_AFTER_SECONDS = 5;
/**
 * The JavaScript heap of the thread that checks a module. A module's WebAssembly memory is not part
 * of it; the declared memory maximum bounds that.
 */
export const HUB_NODE_INSPECTOR_OLD_GENERATION_MB = 128;
export const HUB_NODE_INSPECTOR_YOUNG_GENERATION_MB = 16;

/**
 * Parts a multipart form, or fields a URL-encoded one, may hold, counted before it is parsed. A
 * form of many tiny parts costs far more to parse than its bytes suggest. Each bound leaves room
 * above what the route takes, so the validator still names a form with a few parts too many.
 */
export const HUB_NODE_FORM_MAX_PARTS = 8;
export const RUNS_FORM_MAX_PARTS = 32;

/** Content-addressed modules never change, so caches may keep them for a year. */
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/**
 * Server runs (ADR 0024). The limits callers see live in `@hexlode/api-contract/runs/runs.constants`;
 * these size the work one API process takes on.
 */
/** Runs one process works on at once. Each blocks a thread of the libuv pool, which has four. */
export const RUNS_MAX_CONCURRENT = 2;
/** Runs one user may have in progress at once, across the process and their session and API keys. */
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

/**
 * How long `/health` reuses its last database check. The route has no rate limit, so container
 * health checks always reach it; repeated calls cost at most one query per window.
 */
export const HEALTH_CHECK_CACHE_MS = 5_000;

export const API_KEY_HEADER = "x-api-key";
export const REQUEST_ID_HEADER = "x-request-id";
export const SHUTDOWN_GRACE_MS = 10_000;
/**
 * Bun closes a connection that sends or receives nothing for this long, a request still being
 * answered included, so it must outlast the slowest route: compose, at `COMPOSE_DEADLINE_MS`.
 * Bun allows at most 255.
 */
export const SERVER_IDLE_TIMEOUT_SECONDS = 180;

/** The service name the API's exceptions and logs carry in PostHog. */
export const REPORTS_SERVICE = "hexlode-api";

/**
 * What PostHog receives in place of an exception's message. Drivers and libraries put parameters
 * and input in messages, so they stay out, as they do in the logs; the type and stack still show.
 */
export const WITHHELD_MESSAGE = "[message withheld]";
