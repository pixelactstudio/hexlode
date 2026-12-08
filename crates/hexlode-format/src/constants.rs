//! Limits and fixed values of the pipeline file and pipeline links. The values shared with the
//! browser engine match `src/features/pipelines/constants.ts`.

/// The `format` field every pipeline file carries.
pub const PIPELINE_FILE_FORMAT: &str = "hexlode-pipeline";
/// The version this crate writes. Older versions are migrated one step at a time on import.
pub const PIPELINE_FILE_VERSION: u32 = 2;
/// The extension of a pipeline file, with its dot.
pub const PIPELINE_FILE_EXTENSION: &str = ".hexlode";
/// The longest pipeline name, in UTF-16 code units as the browser counts them.
pub const MAX_PIPELINE_NAME_LENGTH: usize = 80;

/// The longest node id and node type, in UTF-16 code units.
pub const MAX_NODE_ID_LENGTH: usize = 80;
/// The longest connection id, in UTF-16 code units.
pub const MAX_CONNECTION_ID_LENGTH: usize = 200;

/// A pipeline file larger than this is refused before it is parsed. A file can hold several
/// watermark logos of up to 512 KB each, so this leaves room for them.
pub const MAX_PIPELINE_FILE_BYTES: usize = 16 * 1024 * 1024;
/// The most nodes a pipeline may have. The browser has no such limit; no real pipeline comes near.
pub const MAX_NODES: usize = 1_000;
/// The most connections a pipeline may have.
pub const MAX_CONNECTIONS: usize = 4_000;

/// The longest tool title and pinned setting label, in UTF-16 code units.
pub const MAX_TOOL_TITLE_LENGTH: usize = 80;
/// The longest tool description, in UTF-16 code units.
pub const MAX_TOOL_DESCRIPTION_LENGTH: usize = 500;
/// The most settings a tool may pin.
pub const MAX_PINNED_SETTINGS: usize = 32;
/// The most custom nodes a pipeline may require.
pub const MAX_CUSTOM_NODES: usize = 64;
/// The prefix of a custom node's type, followed by the SHA-256 of its module in lowercase hex.
pub const CUSTOM_NODE_PREFIX: &str = "custom:";

/// Where a pipeline link opens: the shared pipeline tool page.
pub const PIPELINE_LINK_PATH: &str = "/tools/shared";
/// How a pipeline link packs its file (compression and encoding), apart from the file's version.
pub const PIPELINE_LINK_VERSION: u32 = 1;
/// The longest part after `#` a pipeline link may have when it is made.
pub const MAX_PIPELINE_LINK_PAYLOAD: usize = 7_800;
/// A pipeline link never unpacks to more than this, so a crafted link cannot fill the memory.
pub const MAX_PIPELINE_LINK_BYTES: usize = 2 * 1024 * 1024;
