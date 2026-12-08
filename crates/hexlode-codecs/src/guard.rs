//! Runs third-party decoders and encoders so that a panic inside one becomes an error.
//!
//! The decoders are written to return errors on bad input, but a panic on a crafted file must not
//! take down the process that runs a whole batch.

use std::panic::{AssertUnwindSafe, catch_unwind};

use crate::error::CodecError;
use crate::types::Format;

/// Runs `work`, turning a panic into [`CodecError::Corrupt`] for decoders or [`CodecError::Io`]
/// for encoders. `work` owns or borrows only data that is dropped when it fails.
pub(crate) fn guarded<T>(
    format: Format,
    operation: Operation,
    work: impl FnOnce() -> Result<T, CodecError>,
) -> Result<T, CodecError> {
    catch_unwind(AssertUnwindSafe(work)).unwrap_or_else(|_| {
        Err(match operation {
            Operation::Decode => CodecError::corrupt(format, "the decoder stopped on invalid data"),
            Operation::Encode => CodecError::encoder(format, "it stopped unexpectedly"),
        })
    })
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum Operation {
    Decode,
    Encode,
}
