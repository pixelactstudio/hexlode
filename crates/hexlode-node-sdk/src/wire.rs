//! How values cross the ABI: packed pointers and lengths, error values, and the output header.
//! The exports [`hexlode_node!`](crate::hexlode_node) writes use these; they are public so a host
//! or a test can read a node's results the same way.

use alloc::vec::Vec;

use crate::Image;

/// Bytes before the pixels of an output: width and height as little-endian `u32`.
pub const HEADER_BYTES: usize = 8;

/// Reads a WebAssembly `i32` as the unsigned value it carries: an address, a length or a size.
pub fn from_wasm_i32(value: i32) -> u32 {
    u32::from_ne_bytes(value.to_ne_bytes())
}

/// Writes an unsigned value into a WebAssembly `i32` with the same bits.
pub fn to_wasm_i32(value: u32) -> i32 {
    i32::from_ne_bytes(value.to_ne_bytes())
}

/// Packs an address and a length into the `i64` the ABI returns: the address in the high 32
/// bits, the length in the low 32 bits. `None` when either does not fit, or the address would
/// make the value negative, which the host reads as an error.
pub fn pack(address: usize, len: usize) -> Option<i64> {
    let address = u32::try_from(address).ok()?;
    let len = u32::try_from(len).ok()?;
    i64::try_from((u64::from(address) << 32) | u64::from(len)).ok()
}

/// The negative `i64` the ABI returns for an error code. The host reports its magnitude, so a
/// code's sign does not matter, and 0 becomes 1.
pub fn error_value(code: i32) -> i64 {
    -i64::from(code.unsigned_abs().max(1))
}

/// The output bytes for an image: the header, then the pixels. Reuses the image's buffer, so the
/// pixels are not copied into a second allocation unless the buffer must grow.
pub fn encode_output(image: Image) -> Vec<u8> {
    let (width, height, mut bytes) = image.into_parts();
    let pixels = bytes.len();
    bytes.reserve_exact(HEADER_BYTES);
    bytes.resize(pixels + HEADER_BYTES, 0);
    bytes.copy_within(..pixels, HEADER_BYTES);
    bytes[..4].copy_from_slice(&width.to_le_bytes());
    bytes[4..HEADER_BYTES].copy_from_slice(&height.to_le_bytes());
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn i32_values_keep_their_bits() {
        assert_eq!(from_wasm_i32(-1), u32::MAX);
        assert_eq!(from_wasm_i32(7), 7);
        assert_eq!(to_wasm_i32(u32::MAX), -1);
        assert_eq!(to_wasm_i32(0x8000_0000), i32::MIN);
        assert_eq!(from_wasm_i32(to_wasm_i32(0x1234_5678)), 0x1234_5678);
    }

    #[test]
    fn packs_addresses_and_lengths() {
        assert_eq!(pack(0x1000, 0x20), Some(0x0000_1000_0000_0020));
        assert_eq!(pack(0x7fff_ffff, 0xffff_ffff), Some(0x7fff_ffff_ffff_ffff));
        assert_eq!(pack(0x8000_0000, 1), None);
        assert_eq!(pack(0, 0x1_0000_0000), None);
    }

    #[test]
    fn error_values_are_negative() {
        assert_eq!(error_value(3), -3);
        assert_eq!(error_value(-3), -3);
        assert_eq!(error_value(0), -1);
        assert_eq!(error_value(i32::MIN), -2_147_483_648);
    }

    #[test]
    fn an_output_is_the_header_then_the_pixels() {
        let image = Image::new(2, 1, vec![1, 2, 3, 4, 5, 6, 7, 8]).expect("valid image");
        assert_eq!(
            encode_output(image),
            vec![2, 0, 0, 0, 1, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]
        );
        let wide = Image::new(300, 1, vec![9; 1200]).expect("valid image");
        let output = encode_output(wide);
        assert_eq!(output[..8], [44, 1, 0, 0, 1, 0, 0, 0]);
        assert_eq!(output.len(), 1208);
        assert!(output[8..].iter().all(|&byte| byte == 9));
    }
}
