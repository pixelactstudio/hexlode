//! The native Hexlode engine. It runs `.hexlode` pipelines with the browser engine's semantics:
//! the same item types and skipping rules (ADR 0003), the same order of work, combining nodes
//! that pass items on by reference (ADR 0011), the same delivered names, and the same warnings.
//! Conformance cases in `packages/conformance/` hold both engines to the same outputs.
//!
//! # Running a pipeline
//!
//! 1. Read the pipeline with [`hexlode_format::PipelineFile::import`] or
//!    [`hexlode_format::decode_link`].
//! 2. Check each input with [`SourceItem::from_path`] or [`SourceItem::from_bytes`].
//! 3. Pick an [`OutputStore`]: [`DirectoryOutput`] writes a folder, [`MemoryOutput`] keeps the
//!    files in memory.
//! 4. Call [`Engine::run`] with [`RunOptions`] and an event sink. The run returns a
//!    [`RunReport`] with counts, failures, warnings and deliveries.
//!
//! # Extension points
//!
//! - **Nodes.** Implement [`Node`] and register a factory for the node type with
//!   [`Registry::register`]. Node types without an implementation get
//!   [`NotImplemented`](registry::NotImplemented), which fails each item with the code
//!   `not_implemented`; [`Registry::missing`] lists them before a run.
//! - **Custom nodes.** Load WebAssembly modules into a [`custom::CustomNodes`] set and run with
//!   its registry. A pipeline that uses a custom node without its module is refused before it
//!   starts with `custom_node_missing`.
//! - **Progress.** Every [`RunEvent`] goes to the event sink, from worker threads. Use a closure,
//!   [`events::channel_sink`] to hand events to another thread, or [`events::ignore_events`].
//! - **Storage.** Implement [`OutputStore`] to deliver files somewhere else.

#![forbid(unsafe_code)]

mod captured;
mod codec;
pub mod compat;
mod compose;
mod control;
pub mod custom;
pub mod error;
pub mod events;
pub mod exif;
mod file_item;
mod ico;
mod image;
mod imaging;
pub mod inspect;
pub mod item;
pub mod limits;
pub mod names;
pub mod node;
pub mod nodes;
pub mod output;
mod pdf;
pub mod pixels;
mod plan;
pub mod registry;
mod run;
pub mod source;
mod spill;
mod text;

/// Warning codes the built-in nodes raise, matching the browser's.
pub mod warnings {
    pub use crate::image::{HEIC_SAVED_AS_JPEG, HEIC_SAVED_AS_PNG, METADATA_DROPPED};
}

pub use error::NodeError;
pub use events::{EventSink, ItemStatus, RunEvent, RunStatus};
pub use item::{Item, ItemMeta};
pub use limits::{ItemLimits, RunLimits};
pub use node::{Node, NodeContext, NodeInput, NodeResult};
pub use output::{Delivery, DirectoryOptions, DirectoryOutput, MemoryOutput, OutputStore};
pub use registry::Registry;
pub use run::{Engine, ItemFailure, ItemWarning, NodeCounts, RunError, RunOptions, RunReport};
pub use source::SourceItem;
