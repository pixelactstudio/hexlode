//! The custom node ABI: export names, the version, and how `i64` results are read.

/// The ABI version this host runs. `hexlode_abi_version` must return it.
pub const ABI_VERSION: i32 = 1;

/// The module's linear memory.
pub const EXPORT_MEMORY: &str = "memory";
/// `() -> i32`: the ABI version the module implements.
pub const EXPORT_ABI_VERSION: &str = "hexlode_abi_version";
/// `(len: i32) -> i32`: allocates `len` bytes and returns their address, or 0 when it cannot.
pub const EXPORT_ALLOC: &str = "hexlode_alloc";
/// `(ptr: i32, len: i32)`: frees bytes `hexlode_alloc` returned.
pub const EXPORT_FREE: &str = "hexlode_free";
/// `() -> i64`: the packed pointer and length of the UTF-8 JSON manifest.
pub const EXPORT_MANIFEST: &str = "hexlode_manifest";
/// `(settings_ptr, settings_len, width, height, rgba_ptr, rgba_len: i32) -> i64`: the packed
/// pointer and length of the output, or a negative error code.
pub const EXPORT_PROCESS: &str = "hexlode_process";

/// Bytes before the pixels of an output: width and height as little-endian `u32`.
pub const OUTPUT_HEADER_BYTES: usize = 8;

/// A region of guest memory a module returned.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Region {
    pub(crate) ptr: u32,
    pub(crate) len: u32,
}

/// Reads a packed `i64` result: the pointer in the high 32 bits and the length in the low 32 bits.
/// A negative value is the module's error code, returned as its magnitude.
pub(crate) fn unpack(value: i64) -> Result<Region, u64> {
    if value < 0 {
        return Err(value.unsigned_abs());
    }
    let bits = value.unsigned_abs();
    Ok(Region {
        ptr: (bits >> 32) as u32,
        len: (bits & u64::from(u32::MAX)) as u32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unpack_splits_pointer_and_length() {
        assert_eq!(
            unpack(0x0000_1000_0000_0020),
            Ok(Region {
                ptr: 0x1000,
                len: 0x20
            })
        );
        assert_eq!(
            unpack(0x7fff_ffff_ffff_ffff),
            Ok(Region {
                ptr: 0x7fff_ffff,
                len: u32::MAX
            })
        );
        assert_eq!(unpack(0), Ok(Region { ptr: 0, len: 0 }));
    }

    #[test]
    fn unpack_reads_negative_values_as_error_codes() {
        assert_eq!(unpack(-1), Err(1));
        assert_eq!(unpack(-42), Err(42));
        assert_eq!(unpack(i64::MIN), Err(1 << 63));
    }
}
