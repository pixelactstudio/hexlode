/** Limits shared by the API and its clients. The API enforces them; clients use them to fail early. */

export const API_VERSION_PREFIX = "/v1";

export const PAGE_LIMIT_DEFAULT = 20;
export const PAGE_LIMIT_MAX = 50;
export const CURSOR_MAX_LENGTH = 200;
export const SEARCH_QUERY_MAX_LENGTH = 100;

export const HUB_PIPELINE_VISIBILITIES = ["public", "unlisted"] as const;
export const HUB_PIPELINE_SORTS = ["stars", "recent"] as const;
export const HUB_PIPELINE_SCOPES = ["public", "mine"] as const;
export const HUB_PIPELINE_TITLE_MAX_LENGTH = 80;
export const HUB_PIPELINE_DESCRIPTION_MAX_LENGTH = 500;
export const HUB_PIPELINE_SLUG_MAX_LENGTH = 64;
export const HUB_PIPELINE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Pipeline files as the Hub stores them. Their shape and every other limit come from
 * `@hexlode/format`; the Hub adds a cap on the serialized size, so a watermark logo cannot fill a row.
 */
export const PIPELINE_FILE_MAX_BYTES = 256 * 1024;
/** Custom-node manifests share the format's limits on setting keys and labels. */
export const PIPELINE_SETTING_KEY_MAX_LENGTH = 80;
export const PIPELINE_TOOL_LABEL_MAX_LENGTH = 80;

/** Custom nodes. Their manifests are described by `customNodeManifestSchema` in `@hexlode/format`. */
/** `public` lists everyone's nodes that are not archived; `mine` lists the caller's own, archived ones included. */
export const HUB_NODE_SCOPES = ["public", "mine"] as const;
export const HUB_NODE_MODULE_MAX_BYTES = 4 * 1024 * 1024;
export const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
/** Multipart framing around the module. */
export const HUB_NODE_UPLOAD_MAX_BYTES = HUB_NODE_MODULE_MAX_BYTES + 64 * 1024;
/** Uploads per user per day, across their session and API keys, refused ones included. */
export const HUB_NODE_UPLOADS_PER_USER_PER_DAY = 20;
/** The module bytes one owner may keep in the Hub, archived nodes included. */
export const HUB_NODE_STORED_BYTES_PER_OWNER = 64 * 1024 * 1024;

/** API keys. */
export const API_KEY_NAME_MAX_LENGTH = 32;
export const API_KEY_MAX_PER_USER = 20;
export const API_KEY_EXPIRY_DAYS_MIN = 1;
export const API_KEY_EXPIRY_DAYS_MAX = 365;
