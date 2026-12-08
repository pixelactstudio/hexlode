//! The one error type every function of the crate returns.

use crate::types::Format;

/// Why a file could not be read, decoded, encoded or rewritten.
///
/// Messages describe the problem in general terms. They never contain image bytes, metadata
/// values or file paths.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CodecError {
    /// The format, or this use of it, is not available in this build.
    #[error("{operation} is not supported for {format}")]
    Unsupported {
        format: Format,
        operation: &'static str,
    },
    /// The file or image is larger than the limits allow.
    #[error("the image is too large: {0}")]
    TooLarge(String),
    /// The bytes are not a valid image of a supported format, or are cut short.
    #[error("the image is damaged or incomplete: {0}")]
    Corrupt(String),
    /// An encoder or the system failed for a reason unrelated to the input.
    #[error("the image could not be processed: {0}")]
    Io(String),
}

impl CodecError {
    pub(crate) fn corrupt(format: Format, detail: impl std::fmt::Display) -> Self {
        Self::Corrupt(format!("{format}: {detail}"))
    }

    pub(crate) fn encoder(format: Format, detail: impl std::fmt::Display) -> Self {
        Self::Io(format!("the {format} encoder failed: {detail}"))
    }
}
