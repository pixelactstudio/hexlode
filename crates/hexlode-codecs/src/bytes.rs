//! Bounds-checked reads of fixed-size integers. Every read returns `None` past the end.

fn array<const N: usize>(bytes: &[u8], at: usize) -> Option<[u8; N]> {
    let end = at.checked_add(N)?;
    bytes.get(at..end)?.try_into().ok()
}

pub(crate) fn u8_at(bytes: &[u8], at: usize) -> Option<u8> {
    bytes.get(at).copied()
}

pub(crate) fn be16(bytes: &[u8], at: usize) -> Option<u16> {
    array(bytes, at).map(u16::from_be_bytes)
}

pub(crate) fn be32(bytes: &[u8], at: usize) -> Option<u32> {
    array(bytes, at).map(u32::from_be_bytes)
}

pub(crate) fn be64(bytes: &[u8], at: usize) -> Option<u64> {
    array(bytes, at).map(u64::from_be_bytes)
}

pub(crate) fn le16(bytes: &[u8], at: usize) -> Option<u16> {
    array(bytes, at).map(u16::from_le_bytes)
}

pub(crate) fn le32(bytes: &[u8], at: usize) -> Option<u32> {
    array(bytes, at).map(u32::from_le_bytes)
}

pub(crate) fn le24(bytes: &[u8], at: usize) -> Option<u32> {
    let [a, b, c]: [u8; 3] = array(bytes, at)?;
    Some(u32::from(a) | (u32::from(b) << 8) | (u32::from(c) << 16))
}

/// A 16-bit value in the given byte order.
pub(crate) fn u16_in(bytes: &[u8], at: usize, little_endian: bool) -> Option<u16> {
    if little_endian {
        le16(bytes, at)
    } else {
        be16(bytes, at)
    }
}

/// A 32-bit value in the given byte order.
pub(crate) fn u32_in(bytes: &[u8], at: usize, little_endian: bool) -> Option<u32> {
    if little_endian {
        le32(bytes, at)
    } else {
        be32(bytes, at)
    }
}

/// The bytes from `start` to `end`, each clamped to the slice, like `Uint8Array.subarray`.
pub(crate) fn clamped(bytes: &[u8], start: usize, end: usize) -> &[u8] {
    let end = end.min(bytes.len());
    let start = start.min(end);
    &bytes[start..end]
}

/// The index of the first `value` at or after `from`.
pub(crate) fn find(bytes: &[u8], value: u8, from: usize) -> Option<usize> {
    let rest = bytes.get(from..)?;
    rest.iter()
        .position(|&byte| byte == value)
        .map(|index| from + index)
}

/// Whether `bytes` holds `prefix` at `at`.
pub(crate) fn has_at(bytes: &[u8], at: usize, prefix: &[u8]) -> bool {
    at.checked_add(prefix.len())
        .and_then(|end| bytes.get(at..end))
        .is_some_and(|found| found == prefix)
}

/// A `u64` as `usize`, saturating on 32-bit targets so that later bounds checks fail cleanly.
pub(crate) fn to_usize(value: u64) -> usize {
    usize::try_from(value).unwrap_or(usize::MAX)
}

/// A `u32` as `usize`.
pub(crate) fn usize_of(value: u32) -> usize {
    to_usize(u64::from(value))
}
