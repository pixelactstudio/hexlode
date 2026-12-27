//! Why a pipeline file or link was refused. The codes match `PipelineFileErrorCode` in the browser
//! engine, so both engines report the same refusal for the same file.

use serde::Serialize;

/// A kind of refusal, for code that reacts to it. Serialised as the browser's `snake_case` code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FileErrorCode {
    /// Not JSON, not an object, or the `format` or `version` field is wrong.
    NotPipelineFile,
    /// Made by a newer version of Hexlode.
    NewerVersion,
    /// Older than any version a migration exists for.
    TooOld,
    /// The structure does not match the schema.
    Damaged,
    /// Uses node types this build does not know.
    UnknownNodes,
    /// A node's settings do not parse.
    InvalidSettings,
    /// Two nodes share an id.
    DuplicateNodeIds,
    /// Two connections share an id.
    DuplicateConnectionIds,
    /// More than one Files node.
    SeveralFilesNodes,
    /// A connection names a node that does not exist.
    MissingNode,
    /// A connection leaves a node from a port it does not have.
    UnknownPort,
    /// The connections form a loop.
    Loop,
    /// The tool pins a setting that does not exist, or one setting twice.
    InvalidPin,
    /// A link with nothing after `#`.
    LinkEmpty,
    /// A link that does not unpack to a pipeline file.
    LinkDamaged,
    /// A link packed by a newer version of Hexlode.
    LinkNewerVersion,
    /// Larger than the native limits on bytes, nodes or connections. Native only.
    TooLarge,
}

impl FileErrorCode {
    /// The code as text, as the browser engine writes it.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::NotPipelineFile => "not_pipeline_file",
            Self::NewerVersion => "newer_version",
            Self::TooOld => "too_old",
            Self::Damaged => "damaged",
            Self::UnknownNodes => "unknown_nodes",
            Self::InvalidSettings => "invalid_settings",
            Self::DuplicateNodeIds => "duplicate_node_ids",
            Self::DuplicateConnectionIds => "duplicate_connection_ids",
            Self::SeveralFilesNodes => "several_files_nodes",
            Self::MissingNode => "missing_node",
            Self::UnknownPort => "unknown_port",
            Self::Loop => "loop",
            Self::InvalidPin => "invalid_pin",
            Self::LinkEmpty => "link_empty",
            Self::LinkDamaged => "link_damaged",
            Self::LinkNewerVersion => "link_newer_version",
            Self::TooLarge => "too_large",
        }
    }
}

impl std::fmt::Display for FileErrorCode {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.as_str())
    }
}

/// A refused pipeline file or link. The message is for people; the code is for code.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, Serialize)]
#[error("{message}")]
pub struct FileError {
    /// The kind of refusal.
    pub code: FileErrorCode,
    /// What is wrong, in the words the browser uses.
    pub message: String,
    /// Where it is wrong, such as the node and setting, when that helps.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl FileError {
    pub(crate) fn new(code: FileErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            detail: None,
        }
    }

    pub(crate) fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }

    pub(crate) fn not_pipeline_file() -> Self {
        Self::new(
            FileErrorCode::NotPipelineFile,
            "This is not a pipeline file.",
        )
    }

    pub(crate) fn damaged(detail: impl Into<String>) -> Self {
        Self::new(FileErrorCode::Damaged, "This pipeline file is damaged.").with_detail(detail)
    }

    pub(crate) fn link_damaged() -> Self {
        Self::new(
            FileErrorCode::LinkDamaged,
            "This link is damaged or incomplete. Ask for it again.",
        )
    }
}

/// Why a pipeline could not be packed into a link.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LinkError {
    /// The pipeline does not fit, usually because of a watermark logo.
    #[error(
        "This pipeline is too large for a link. Export the pipeline file and send that instead."
    )]
    TooLong,
    /// Writing or compressing the pipeline failed.
    #[error("The pipeline could not be packed into a link: {0}")]
    Pack(String),
}
