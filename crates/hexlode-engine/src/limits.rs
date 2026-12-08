//! Limits that bound every item and every run. The per-item defaults match the browser's
//! file intake (`image-input/constants.ts`).

use std::time::Duration;

/// The largest input file, in bytes (`MAX_INPUT_BYTES`).
pub const MAX_INPUT_BYTES: u64 = 256 * 1024 * 1024;
/// The most bytes of RGBA pixels one image may decode to (`MAX_DECODE_BYTES`).
pub const MAX_DECODE_BYTES: u64 = 400 * 1024 * 1024;
/// The longest side of an image (`MAX_IMAGE_DIMENSION`).
pub const MAX_IMAGE_DIMENSION: u32 = 16_383;
/// How much of a file is read to find its format and size (`HEADER_READ_BYTES`).
pub const HEADER_READ_BYTES: usize = 512 * 1024;
/// A worker holds the file, its pixels and a resized or encoded copy at once
/// (`WORKER_MEMORY_PER_DECODED_BYTE`).
pub const MEMORY_PER_DECODED_BYTE: u64 = 5;
/// The most source items one run takes.
pub const MAX_SOURCES: usize = 1_000_000;
/// The most items one node may produce from one item.
pub const MAX_OUTPUTS_PER_ITEM: usize = 10_000;
/// Stack size of each worker thread. Items travel depth first through up to 1000 nodes.
pub const WORKER_STACK_BYTES: usize = 16 * 1024 * 1024;

/// Limits on one item.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ItemLimits {
    /// The largest input file, in bytes.
    pub max_input_bytes: u64,
    /// The most bytes of RGBA pixels an image may decode to.
    pub max_decode_bytes: u64,
    /// The longest side of an image.
    pub max_dimension: u32,
    /// The most items a node may produce from one item.
    pub max_outputs: usize,
}

impl Default for ItemLimits {
    fn default() -> Self {
        Self {
            max_input_bytes: MAX_INPUT_BYTES,
            max_decode_bytes: MAX_DECODE_BYTES,
            max_dimension: MAX_IMAGE_DIMENSION,
            max_outputs: MAX_OUTPUTS_PER_ITEM,
        }
    }
}

impl ItemLimits {
    /// Whether an image of this size may be decoded.
    pub fn allows_size(&self, width: u32, height: u32) -> bool {
        width > 0
            && height > 0
            && width <= self.max_dimension
            && height <= self.max_dimension
            && u64::from(width) * u64::from(height) * 4 <= self.max_decode_bytes
    }
}

/// Limits on a whole run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RunLimits {
    /// The most source items.
    pub max_sources: usize,
    /// The run stops, with the status `timed-out`, once this much time has passed.
    pub timeout: Option<Duration>,
}

impl Default for RunLimits {
    fn default() -> Self {
        Self {
            max_sources: MAX_SOURCES,
            timeout: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_bounded_by_side_and_area() {
        let limits = ItemLimits::default();
        assert!(limits.allows_size(1, 1));
        assert!(limits.allows_size(10_000, 10_000));
        assert!(!limits.allows_size(0, 10));
        assert!(!limits.allows_size(16_384, 1));
        assert!(!limits.allows_size(16_383, 16_383));
    }
}
