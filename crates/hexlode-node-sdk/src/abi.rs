//! The bodies of the exports [`hexlode_node!`](crate::hexlode_node) writes. This is the only
//! module with unsafe code: the host hands the node addresses in its own linear memory, and these
//! functions turn them back into Rust values.
//!
//! The host is trusted only as far as the ABI says. It passes blocks [`alloc`] returned and filled;
//! everything else (null addresses, zero lengths, sizes that do not match the pixels) is checked
//! and returned as an error code.

use ::alloc::alloc::{Layout, alloc as allocate, dealloc};
use ::alloc::vec::Vec;
use core::{ptr, slice};

use crate::wire::{encode_output, error_value, from_wasm_i32, pack, to_wasm_i32};
use crate::{Image, ProcessFn, codes};

/// `hexlode_alloc`: allocates `len` bytes and returns their address, or 0 when `len` is 0 or the
/// allocation fails. Blocks have alignment 1, so a pixel block can become a `Vec<u8>`.
pub fn alloc(len: i32) -> i32 {
    let Some(layout) = layout(len) else {
        return 0;
    };
    // SAFETY: `layout` has a non-zero size, as `layout` checks.
    let block = unsafe { allocate(layout) };
    let Ok(address) = u32::try_from(block.expose_provenance()) else {
        // A wasm32 address always fits; free the block rather than return a wrong one.
        // SAFETY: `block` came from `allocate` with `layout` just above.
        unsafe { dealloc(block, layout) };
        return 0;
    };
    to_wasm_i32(address)
}

/// `hexlode_free`: frees a block [`alloc`] returned. Null addresses and zero lengths do nothing.
///
/// # Safety
///
/// `address` and `len` must be a block `alloc` returned, with the same length, that was not freed
/// or handed to [`process`].
pub unsafe fn free(address: i32, len: i32) {
    let address = from_wasm_i32(address) as usize;
    let Some(layout) = layout(len) else {
        return;
    };
    if address == 0 {
        return;
    }
    // SAFETY: the caller passes a live block from `alloc`, which allocated it with this layout.
    unsafe { dealloc(ptr::with_exposed_provenance_mut(address), layout) };
}

/// `hexlode_manifest`: the packed address and length of the manifest, which lives in the
/// module's static data.
pub fn manifest(json: &'static str) -> i64 {
    pack(json.as_ptr().expose_provenance(), json.len())
        .unwrap_or_else(|| error_value(codes::BAD_OUTPUT))
}

/// `hexlode_process`: runs the node on one image. The output stays allocated; the host reads it
/// and then discards the whole instance.
///
/// # Safety
///
/// `settings_ptr` and `settings_len` must be a block `alloc` returned and the host filled with
/// the settings, and `rgba_ptr` and `rgba_len` a block `alloc` returned and filled with the
/// pixels, neither freed. The pixel block passes to this function, which frees or returns it.
pub unsafe fn process(
    settings_ptr: i32,
    settings_len: i32,
    width: i32,
    height: i32,
    rgba_ptr: i32,
    rgba_len: i32,
    node: ProcessFn,
) -> i64 {
    let settings_address = from_wasm_i32(settings_ptr) as usize;
    let settings_size = from_wasm_i32(settings_len) as usize;
    let rgba_address = from_wasm_i32(rgba_ptr) as usize;
    let rgba_size = from_wasm_i32(rgba_len) as usize;
    if settings_address == 0 || settings_size == 0 || rgba_address == 0 || rgba_size == 0 {
        return error_value(codes::BAD_INPUT);
    }

    // SAFETY: the host filled `settings_size` bytes at `settings_address`, a live block from
    // `alloc`, and nothing writes to it while the node runs.
    let settings = unsafe {
        slice::from_raw_parts(
            ptr::with_exposed_provenance::<u8>(settings_address),
            settings_size,
        )
    };
    // SAFETY: the block came from `alloc` with `Layout::array::<u8>(rgba_size)`, the layout a
    // `Vec<u8>` with capacity `rgba_size` owns; the host filled all of it and hands it over.
    let rgba = unsafe {
        Vec::from_raw_parts(
            ptr::with_exposed_provenance_mut::<u8>(rgba_address),
            rgba_size,
            rgba_size,
        )
    };

    let width = from_wasm_i32(width);
    let height = from_wasm_i32(height);
    let Ok(image) = Image::new(width, height, rgba) else {
        return error_value(codes::BAD_INPUT);
    };
    match node(settings, image) {
        Ok(output) => {
            let bytes = encode_output(output).leak();
            pack(bytes.as_mut_ptr().expose_provenance(), bytes.len())
                .unwrap_or_else(|| error_value(codes::BAD_OUTPUT))
        }
        Err(code) => error_value(code),
    }
}

/// The layout of a block of `len` bytes, or `None` for an empty or impossible block.
fn layout(len: i32) -> Option<Layout> {
    let size = from_wasm_i32(len) as usize;
    if size == 0 {
        return None;
    }
    Layout::array::<u8>(size).ok()
}
