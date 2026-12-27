export const PIPELINE_FILE_FORMAT = "hexlode-pipeline";
/** Version 2 adds the optional `tool` field. */
export const PIPELINE_FILE_VERSION = 2;
export const PIPELINE_FILE_EXTENSION = ".json";
/** Where the website serves the JSON Schemas. */
export const JSON_SCHEMA_BASE_URL = "https://hexlode.damnlabs.com/schema";
export const PIPELINE_SCHEMA_URL = `${JSON_SCHEMA_BASE_URL}/pipeline.schema.json`;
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
