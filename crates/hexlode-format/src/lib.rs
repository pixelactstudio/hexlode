//! The `.hexlode` pipeline file, shared by the browser engine and the native engine.
//!
//! - [`PipelineFile::import`] reads a file: it migrates older versions, checks the structure and
//!   the limits, then checks the graph against the node catalogue and returns a
//!   [`ValidPipeline`] with each node's parsed settings and a topological order.
//! - [`decode_link`] reads a pipeline link, and [`link_payload`] and [`link_url`] write one.
//! - [`catalogue`] lists every node type with its ports, the item types it accepts and produces,
//!   and its settings with the browser's defaults and limits.
//! - [`items`] holds the item types (`kind:format`) that connections carry.
//!
//! Every refusal is a [`FileError`] whose [`FileErrorCode`] matches the browser's error codes, so
//! callers can tell refusals apart without reading messages.

#![forbid(unsafe_code)]

pub mod catalogue;
pub mod constants;
mod error;
mod fields;
mod file;
pub mod items;
mod link;
mod migrate;
mod validate;

pub use catalogue::{CATALOGUE, NodeInfo, NodeSettings, NodeSettingsError, node_info};
pub use error::{FileError, FileErrorCode, LinkError};
pub use fields::SettingsError;
pub use file::{
    Connection, CustomNodeRef, NodePosition, PinnedSetting, Pipeline, PipelineFile, PipelineNode,
    Requires, Tool, pipeline_file_name,
};
pub use items::{ItemFormat, ItemKind, ItemTypeSet};
pub use link::{decode_link, link_payload, link_url};
pub use validate::{ValidPipeline, topological_order, validate};
