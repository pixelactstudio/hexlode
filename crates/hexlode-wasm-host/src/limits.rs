//! What one custom node may use. The numbers are the contract's, and the browser host in
//! `packages/core/src/custom-nodes` applies the same ones.

/// The largest module, in bytes.
pub const MAX_MODULE_BYTES: usize = 4 * 1024 * 1024;
/// The most linear memory a module may have, declared or grown, in bytes.
pub const MAX_MEMORY_BYTES: usize = 512 * 1024 * 1024;
/// The most elements a module's tables may hold together. Rust and C modules keep one table of
/// the functions they call indirectly, a few thousand at most.
pub const MAX_TABLE_ELEMENTS: usize = 100_000;
/// The largest manifest, in bytes, as `@hexlode/format` allows.
pub const MAX_MANIFEST_BYTES: usize = 16 * 1024;
/// The largest settings document, in bytes, as `@hexlode/format` allows.
pub const MAX_SETTINGS_BYTES: usize = 16 * 1024;
/// The longest side of an input or output image, as the engine allows.
pub const MAX_DIMENSION: u32 = 16_383;
/// The most RGBA bytes of an input or output image, as the engine decodes at most.
pub const MAX_IMAGE_BYTES: u64 = 400 * 1024 * 1024;
/// Fuel for one `hexlode_process` call, instantiation included. The browser stops a call after 30
/// seconds; fuel counts WebAssembly operations instead, so a module stops at the same point on
/// every machine. This allows thirty billion operations, which a compiled module runs in roughly
/// the browser's time.
pub const PROCESS_FUEL: u64 = 30_000_000_000;
/// Fuel for reading a module's ABI version and manifest when it loads, instantiation included. The
/// browser allows 5 seconds.
pub const INSPECT_FUEL: u64 = 5_000_000_000;

/// Limits on loading and running one custom node.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// The largest module, in bytes.
    pub max_module_bytes: usize,
    /// The most linear memory, in bytes. Growth past it fails as `memory.grow` returning -1.
    pub max_memory_bytes: usize,
    /// The largest manifest, in bytes.
    pub max_manifest_bytes: usize,
    /// The largest settings document, in bytes.
    pub max_settings_bytes: usize,
    /// The longest side of an input or output image.
    pub max_dimension: u32,
    /// The most RGBA bytes of an input or output image.
    pub max_image_bytes: u64,
    /// Fuel for one `hexlode_process` call.
    pub process_fuel: u64,
    /// Fuel for reading the ABI version and manifest when a module loads.
    pub inspect_fuel: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_module_bytes: MAX_MODULE_BYTES,
            max_memory_bytes: MAX_MEMORY_BYTES,
            max_manifest_bytes: MAX_MANIFEST_BYTES,
            max_settings_bytes: MAX_SETTINGS_BYTES,
            max_dimension: MAX_DIMENSION,
            max_image_bytes: MAX_IMAGE_BYTES,
            process_fuel: PROCESS_FUEL,
            inspect_fuel: INSPECT_FUEL,
        }
    }
}

impl Limits {
    /// Whether an image of this size may go into or come out of a node: both sides from 1 to
    /// [`max_dimension`](Self::max_dimension), and its RGBA bytes within
    /// [`max_image_bytes`](Self::max_image_bytes).
    pub fn allows_size(&self, width: u32, height: u32) -> bool {
        width > 0
            && height > 0
            && width <= self.max_dimension
            && height <= self.max_dimension
            && (u64::from(width) * u64::from(height))
                .checked_mul(4)
                .is_some_and(|bytes| bytes <= self.max_image_bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_bounded_by_side_and_bytes() {
        let limits = Limits {
            max_dimension: 100,
            max_image_bytes: 4_000,
            ..Limits::default()
        };
        assert!(limits.allows_size(10, 100));
        assert!(limits.allows_size(100, 10));
        assert!(!limits.allows_size(0, 1));
        assert!(!limits.allows_size(1, 0));
        assert!(!limits.allows_size(101, 1));
        assert!(!limits.allows_size(11, 100));
    }

    #[test]
    fn the_defaults_allow_the_largest_image_the_engine_decodes() {
        let limits = Limits::default();
        assert!(limits.allows_size(16_383, 6_400));
        assert!(!limits.allows_size(16_383, 6_401));
        assert!(!limits.allows_size(16_384, 1));
        assert!(!limits.allows_size(u32::MAX, u32::MAX));
    }
}
