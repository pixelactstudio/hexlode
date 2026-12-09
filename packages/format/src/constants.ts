export const PIPELINE_FILE_FORMAT = "hexlode-pipeline";
/** Version 2 adds the optional `tool` and `requires` fields. */
export const PIPELINE_FILE_VERSION = 2;
export const PIPELINE_FILE_EXTENSION = ".hexlode";
export const PIPELINE_FILE_MIME = "application/json";

export const MAX_PIPELINE_NAME_LENGTH = 80;
export const MAX_NODE_ID_LENGTH = 80;
export const MAX_NODE_TYPE_LENGTH = 80;
export const MAX_CONNECTION_ID_LENGTH = 200;
/** Far above any pipeline built by hand, low enough that checking one stays instant. */
export const MAX_PIPELINE_NODES = 500;
export const MAX_PIPELINE_CONNECTIONS = 2000;

/** A tool's title and description, shown above its drop area. */
export const MAX_TOOL_TITLE_LENGTH = 80;
export const MAX_TOOL_DESCRIPTION_LENGTH = 500;
/** A tool shows each pinned setting as a field, so a long list stops being a tool. */
export const MAX_PINNED_SETTINGS = 24;
export const MAX_PIN_LABEL_LENGTH = 80;
export const MAX_SETTING_KEY_LENGTH = 80;

/** Custom nodes a pipeline may use, and the length of the id each is published under. */
export const MAX_CUSTOM_NODES = 32;
export const MAX_CUSTOM_NODE_ID_LENGTH = 200;
/** A custom node's type: `custom:` and the SHA-256 of its WebAssembly module in lowercase hex. */
export const CUSTOM_NODE_TYPE_PREFIX = "custom:";
export const SHA256_HEX = /^[0-9a-f]{64}$/;
export const CUSTOM_NODE_TYPE = /^custom:[0-9a-f]{64}$/;

/** Where a pipeline link opens: the shared pipeline tool page. */
export const PIPELINE_LINK_PATH = "/tools/shared";
/** How a pipeline link packs its file (compression and encoding), apart from the file's version. */
export const PIPELINE_LINK_VERSION = 1;
/**
 * The longest part after `#` a pipeline link may have. Chat apps, email and every browser keep
 * links this long; a pipeline that needs more is shared as a file.
 */
export const MAX_PIPELINE_LINK_PAYLOAD = 7800;
/** A pipeline link never unpacks to more than this, so a crafted link cannot fill the memory. */
export const MAX_PIPELINE_LINK_BYTES = 2 * 1024 * 1024;

/** A `#rrggbb` or `#rrggbbaa` colour in node settings. */
export const HEX_COLOUR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

/** A custom node's manifest: what its module says about itself through `hexlode_manifest`. */
export const MAX_CUSTOM_NODE_MANIFEST_BYTES = 16 * 1024;
export const MAX_CUSTOM_NODE_NAME_LENGTH = 60;
export const MAX_CUSTOM_NODE_VERSION_LENGTH = 32;
export const MAX_CUSTOM_NODE_DESCRIPTION_LENGTH = 500;
/** A custom node's settings, and the values one enumerated setting may take. */
export const MAX_CUSTOM_NODE_SETTINGS = 32;
export const MAX_CUSTOM_NODE_ENUM_VALUES = 32;
export const MAX_CUSTOM_NODE_LABEL_LENGTH = 80;
/** The longest text a custom node's string setting may hold. */
export const MAX_CUSTOM_NODE_TEXT_LENGTH = 1000;
/** A custom node's settings as JSON, the way they are copied into its module. */
export const MAX_CUSTOM_NODE_SETTINGS_BYTES = 16 * 1024;
/** `1.2.3` or `1.2.3-beta.1`. */
export const CUSTOM_NODE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
/** A custom node's setting key: a letter, then letters, digits or underscores. */
export const CUSTOM_NODE_SETTING_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;
