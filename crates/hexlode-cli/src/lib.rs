//! The `hexlode` command. It runs `.hexlode` pipelines and pipeline links on local files with the
//! native engine, checks pipelines, lists the node types this build runs, inspects images,
//! watches folders (`hexlode watch`), and serves the same functions to agents as a Model Context
//! Protocol server (`hexlode mcp`).
//!
//! The binary in `main.rs` only parses the command line and calls [`commands::dispatch`]. Each
//! command lives in [`commands`] and returns an [`Exit`] or a [`Failure`], so other front ends,
//! such as a file watcher or an MCP server, can call the same functions.
//!
//! # Extension points
//!
//! - **A subcommand.** Add a variant to [`cli::Command`] with its arguments, a module in
//!   [`commands`] with a `command` function, and an arm in [`commands::dispatch`]. Report
//!   failures as a [`Failure`] with the [`Exit`] class that fits, so scripts can tell them apart.
//! - **`watch`.** [`commands::watch`] reads the pipeline once, then runs each batch of settled
//!   files through [`commands::run::execute`]. Each batch is one Run with its own Delivery.
//! - **`mcp`.** [`commands::mcp`] serves [`commands::nodes::rows`],
//!   [`commands::validate::check`], [`commands::run::execute`] and
//!   [`commands::inspect::inspect_path`] as tools, inside the folders `--allow` names. Their
//!   results are `Serialize`, so the tool results are the same JSON that `--json` prints.
//! - **Custom nodes.** [`custom_nodes::prepare`] loads the modules a pipeline needs from files and
//!   a Hub into a registry for [`hexlode_engine::Engine::new`], and refuses a pipeline whose
//!   modules nobody gave with `custom_node_missing`.
//! - **Custom nodes.** [`custom_nodes::prepare`] loads the modules a pipeline needs from files and
//!   a Hub into a registry for [`hexlode_engine::Engine::new`], and refuses a pipeline whose
//!   modules nobody gave with `custom_node_missing`.
//! - **Progress.** [`progress::Progress`] turns run events into lines on stderr. Any closure
//!   taking a [`hexlode_engine::RunEvent`] can take its place in [`commands::run::execute`].

#![forbid(unsafe_code)]

pub mod cli;
pub mod commands;
pub mod custom_nodes;
pub mod exit;
pub mod inputs;
pub mod paths;
pub mod pipeline_source;
pub mod progress;
pub mod report;

pub use exit::{Exit, Failure};
