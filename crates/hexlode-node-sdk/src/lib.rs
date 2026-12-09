//! Write Hexlode custom nodes in Rust (ADR 0023).
//!
//! A custom node is a WebAssembly module with no imports that turns one image into another. Write
//! a function from the settings and an [`Image`] to a new [`Image`], describe the node in a JSON
//! manifest, and let [`hexlode_node!`] write the ABI's exports:
//!
//! ```ignore
//! #![cfg_attr(target_arch = "wasm32", no_std)]
//!
//! use hexlode_node_sdk::{Image, hexlode_node, parse_settings};
//!
//! #[derive(serde::Deserialize)]
//! #[serde(deny_unknown_fields)]
//! struct Settings {}
//!
//! const MANIFEST: &str = r#"{"name":"Invert","version":"1.0.0","description":"Inverts colours.","settings":{"type":"object","properties":{}}}"#;
//!
//! fn process(settings: &[u8], mut image: Image) -> Result<Image, i32> {
//!     let Settings {} = parse_settings(settings)?;
//!     for pixel in image.pixels_mut() {
//!         for channel in &mut pixel[..3] {
//!             *channel = 255 - *channel;
//!         }
//!     }
//!     Ok(image)
//! }
//!
//! hexlode_node!(manifest = MANIFEST, process = process);
//! ```
//!
//! Build it with `cargo build --target wasm32-unknown-unknown --release` as a `cdylib`, with
//! `panic = "abort"` in the release profile and the linker argument `--max-memory=536870912`, so
//! the module declares the memory maximum every host requires. `crates/hexlode-node-sdk/README.md`
//! covers building and publishing a node.
//!
//! # Settings
//!
//! The manifest's `settings` describe the node's settings in the subset of JSON Schema that
//! `@hexlode/format` defines. Before every call the host checks the settings against it, refuses
//! keys it does not describe, and fills in every default, so the node receives a complete JSON
//! object. Whole numbers arrive without a fraction, so an integer setting parses as an integer.
//!
//! # What the crate provides on wasm32
//!
//! - The ABI exports, from [`hexlode_node!`]: `hexlode_abi_version`, `hexlode_alloc`,
//!   `hexlode_free`, `hexlode_manifest` and `hexlode_process`. The module's `memory` is exported
//!   by the Rust toolchain.
//! - With the default `runtime` feature, a global allocator and a panic handler, which a `no_std`
//!   node needs. The allocator is `dlmalloc`, the allocator Rust's own `std` uses on wasm32, so
//!   freed memory is reused and a node can allocate an output as large as its input. A panic
//!   executes `unreachable` at once: WebAssembly cannot unwind, so the host stops the module and
//!   reports the code `trap` instead of letting it loop until it runs out of fuel. A node that
//!   uses `std` brings both of its own and turns the feature off.
//!
//! On other targets the macro only checks the manifest and the process function's types, so a
//! node's crate also builds and tests natively.
//!
//! # Errors
//!
//! A process function returns `Err(code)` with a positive code; the host reports it as the error
//! `guest_error` with that code. The SDK uses the codes in [`codes`]; a node's own codes start at
//! [`codes::FIRST_NODE_CODE`].

#![cfg_attr(not(test), no_std)]
#![deny(unsafe_op_in_unsafe_fn)]

extern crate alloc;

#[cfg(target_arch = "wasm32")]
#[doc(hidden)]
#[allow(unsafe_code)]
pub mod abi;
mod image;
#[cfg(all(target_arch = "wasm32", feature = "runtime", not(test)))]
mod runtime;
mod settings;
pub mod wire;

pub use alloc::vec::Vec;

pub use image::Image;
pub use settings::parse_settings;

/// The ABI version this crate implements.
pub const ABI_VERSION: i32 = 1;

/// A node's process function: the settings JSON and the input image to the output image, or an
/// error code.
pub type ProcessFn = fn(&[u8], Image) -> Result<Image, i32>;

/// The error codes the SDK returns. The host reports a code `n` as `guest_error` with code `n`.
pub mod codes {
    /// The settings are not JSON or do not fit the node's settings type.
    pub const BAD_SETTINGS: i32 = 1;
    /// The host passed pointers, lengths or a size that do not describe an image.
    pub const BAD_INPUT: i32 = 2;
    /// An image's pixels do not match its width and height.
    pub const BAD_IMAGE: i32 = 3;
    /// The output is too large to return through the ABI.
    pub const BAD_OUTPUT: i32 = 4;
    /// The first code a node may use for its own errors. Codes below it belong to the SDK.
    pub const FIRST_NODE_CODE: i32 = 100;
}

/// Writes the ABI exports of a custom node.
///
/// - `manifest`: a `&'static str` holding the manifest JSON,
///   `{ "name", "version", "description", "settings": <JSON Schema with "type": "object"> }`.
/// - `process`: the path of a function `fn(&[u8], Image) -> Result<Image, i32>` that receives the
///   settings JSON and the input image.
///
/// Use it once per crate, at the crate root. On wasm32 it writes `#[no_mangle]` functions, so it
/// allows `unsafe_code` on them; a crate that forbids `unsafe_code` cannot use it.
#[macro_export]
macro_rules! hexlode_node {
    (manifest = $manifest:expr, process = $process:path $(,)?) => {
        /// Returns the ABI version this node implements.
        #[cfg(target_arch = "wasm32")]
        #[allow(unsafe_code)]
        #[unsafe(no_mangle)]
        pub extern "C" fn hexlode_abi_version() -> i32 {
            $crate::ABI_VERSION
        }

        /// Allocates `len` bytes for the host to write into, or returns 0.
        #[cfg(target_arch = "wasm32")]
        #[allow(unsafe_code)]
        #[unsafe(no_mangle)]
        pub extern "C" fn hexlode_alloc(len: i32) -> i32 {
            $crate::abi::alloc(len)
        }

        /// Frees bytes `hexlode_alloc` returned.
        ///
        /// # Safety
        ///
        /// `ptr` and `len` must be a block `hexlode_alloc` returned that was not freed or handed
        /// to `hexlode_process`.
        #[cfg(target_arch = "wasm32")]
        #[allow(unsafe_code)]
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn hexlode_free(ptr: i32, len: i32) {
            // SAFETY: the caller upholds this function's contract, which is `free`'s.
            unsafe { $crate::abi::free(ptr, len) }
        }

        /// Returns the packed pointer and length of the manifest.
        #[cfg(target_arch = "wasm32")]
        #[allow(unsafe_code)]
        #[unsafe(no_mangle)]
        pub extern "C" fn hexlode_manifest() -> i64 {
            $crate::abi::manifest($manifest)
        }

        /// Runs the node on one image and returns the packed pointer and length of the output,
        /// or a negative error code.
        ///
        /// # Safety
        ///
        /// The settings and the pixels must each be a block `hexlode_alloc` returned, filled by
        /// the host, and not freed. The pixel block passes to the node.
        #[cfg(target_arch = "wasm32")]
        #[allow(unsafe_code)]
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn hexlode_process(
            settings_ptr: i32,
            settings_len: i32,
            width: i32,
            height: i32,
            rgba_ptr: i32,
            rgba_len: i32,
        ) -> i64 {
            // SAFETY: the caller upholds this function's contract, which is `process`'s.
            unsafe {
                $crate::abi::process(
                    settings_ptr,
                    settings_len,
                    width,
                    height,
                    rgba_ptr,
                    rgba_len,
                    $process,
                )
            }
        }

        // Elsewhere, check the types so the node's crate builds and its code counts as used.
        #[cfg(not(target_arch = "wasm32"))]
        const _: () = {
            let _: &'static str = $manifest;
            let _: $crate::ProcessFn = $process;
        };
    };
}
