import { HUB_NODE_UPLOAD_MAX_BYTES, PIPELINE_FILE_MAX_BYTES } from "@hexlode/api-contract/constants";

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

/** Slugs are the title in kebab-case plus a random suffix, so titles need not be unique. */
export const SLUG_TITLE_MAX_LENGTH = 48;
export const SLUG_SUFFIX_LENGTH = 6;
export const SLUG_SUFFIX_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
export const SLUG_CREATE_ATTEMPTS = 3;

/** Content-addressed modules never change, so caches may keep them for a year. */
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

export const API_KEY_HEADER = "x-api-key";
export const REQUEST_ID_HEADER = "x-request-id";
export const SHUTDOWN_GRACE_MS = 10_000;
