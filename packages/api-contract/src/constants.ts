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

/** Pipeline files as the Hub stores them. */
export const PIPELINE_FILE_FORMAT = "hexlode-pipeline";
export const PIPELINE_FILE_VERSIONS = [1, 2] as const;
export const PIPELINE_FILE_MAX_BYTES = 256 * 1024;
export const PIPELINE_NAME_MAX_LENGTH = 80;
export const PIPELINE_MAX_NODES = 200;
export const PIPELINE_MAX_CONNECTIONS = 400;
export const PIPELINE_ID_MAX_LENGTH = 80;
export const PIPELINE_PORT_MAX_LENGTH = 40;
export const PIPELINE_SETTING_KEY_MAX_LENGTH = 80;
export const PIPELINE_MAX_SETTINGS_PER_NODE = 64;
export const PIPELINE_TOOL_MAX_PINNED = 32;
export const PIPELINE_TOOL_LABEL_MAX_LENGTH = 80;
export const PIPELINE_MAX_CUSTOM_NODES = 32;
export const PIPELINE_COORDINATE_LIMIT = 1_000_000;
/** Built-in node types are kebab-case words; custom nodes are named by the SHA-256 of their module. */
export const PIPELINE_NODE_TYPE_PATTERN = /^(?:[a-z][a-z0-9-]{0,39}|custom:[0-9a-f]{64})$/;

/** Custom nodes. Their manifests are described by `customNodeManifestSchema` in `@hexlode/format`. */
export const HUB_NODE_MODULE_MAX_BYTES = 4 * 1024 * 1024;
export const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
/** Multipart framing around the module. */
export const HUB_NODE_UPLOAD_MAX_BYTES = HUB_NODE_MODULE_MAX_BYTES + 64 * 1024;

/** API keys. */
export const API_KEY_NAME_MAX_LENGTH = 32;
export const API_KEY_MAX_PER_USER = 20;
export const API_KEY_EXPIRY_DAYS_MIN = 1;
export const API_KEY_EXPIRY_DAYS_MAX = 365;
