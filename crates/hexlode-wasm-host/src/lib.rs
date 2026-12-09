//! Runs Hexlode custom nodes natively (ADR 0023).
//!
//! A custom node is a WebAssembly module with no imports that turns one image's RGBA pixels into
//! new pixels. Its ABI is fixed in `docs/platform/contract.md`:
//!
//! - `memory`, the module's own linear memory.
//! - `hexlode_abi_version() -> i32`, which returns [`ABI_VERSION`].
//! - `hexlode_alloc(len: i32) -> i32` and `hexlode_free(ptr: i32, len: i32)`.
//! - `hexlode_manifest() -> i64`, the pointer (high 32 bits) and length (low 32 bits) of a UTF-8
//!   JSON [`Manifest`].
//! - `hexlode_process(settings_ptr, settings_len, width, height, rgba_ptr, rgba_len) -> i64`, the
//!   pointer and length of the output: an 8-byte header holding the width and height as
//!   little-endian `u32`, then RGBA8 pixels. A negative value is an error code.
//!
//! # Running a node
//!
//! 1. Make one [`Host`] with [`Limits`] and keep it: it owns the wasmtime engine and a bounded cache
//!    of compiled modules keyed by SHA-256.
//! 2. [`Host::load`] checks the module's size, compiles it, checks its imports and exports, and
//!    reads and checks its manifest. Loading the same bytes again returns the cached module.
//!    [`Host::load_expecting`] also checks the bytes against the SHA-256 they were fetched under.
//! 3. [`CustomNodeModule::process`] checks the settings against the manifest, fills in their
//!    defaults, and runs the node on one image in a fresh instance, so nothing carries over from
//!    one call to the next.
//!
//! # What the sandbox enforces
//!
//! - No imports: the module can reach nothing outside its own memory.
//! - Module size, linear memory, table size, run time (wasmtime fuel), manifest and settings size,
//!   and image size, in [`Limits`]. They match the browser host's.
//! - The module's memory must declare a maximum of at most [`MAX_MEMORY_BYTES`], as the browser
//!   host requires; a module without one is refused with `out_of_memory` when it loads.
//! - The manifest and the settings follow the subset of JSON Schema that `@hexlode/format`
//!   defines, checked by the same rules.
//! - Every pointer and length the module returns is checked against its memory before the host
//!   reads it, and the output header must match the output length.
//!
//! Every failure is a [`HostError`] with a stable [`code`](HostError::code).

#![forbid(unsafe_code)]

mod abi;
mod digest;
mod error;
mod host;
mod limits;
mod manifest;
mod module;

pub use abi::{
    ABI_VERSION, EXPORT_ABI_VERSION, EXPORT_ALLOC, EXPORT_FREE, EXPORT_MANIFEST, EXPORT_MEMORY,
    EXPORT_PROCESS, OUTPUT_HEADER_BYTES,
};
pub use digest::sha256_hex;
pub use error::HostError;
pub use host::{DEFAULT_CACHE_CAPACITY, Host};
pub use limits::{
    INSPECT_FUEL, Limits, MAX_DIMENSION, MAX_IMAGE_BYTES, MAX_MANIFEST_BYTES, MAX_MEMORY_BYTES,
    MAX_MODULE_BYTES, MAX_SETTINGS_BYTES, MAX_TABLE_ELEMENTS, PROCESS_FUEL,
};
pub use manifest::{
    BooleanSetting, Manifest, NumberSetting, ObjectType, Setting, SettingsSchema, StringSetting,
};
pub use module::{CustomNodeModule, Image};
