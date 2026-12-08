//! The `hexlode` command. It runs `.hexlode` pipelines and pipeline links on local files with the
//! native engine, checks pipelines, and lists the node types this build runs.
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
//! - **`watch`.** Read the pipeline once with [`pipeline_source::read_pipeline`], then for each
//!   batch of new files call [`inputs::collect`] and [`commands::run::execute`] with a fresh
//!   [`hexlode_engine::DirectoryOutput`]. Each batch is one Run with its own Delivery.
//! - **`mcp`.** Serve [`commands::nodes::rows`], [`commands::validate::check`] and
//!   [`commands::run::execute`] as tools. Their results are `Serialize`, so the tool results
//!   are the same JSON that `--json` prints.
//! - **Progress.** [`progress::Progress`] turns run events into lines on stderr. Any closure
//!   taking a [`hexlode_engine::RunEvent`] can take its place in [`commands::run::execute`].

#![forbid(unsafe_code)]

pub mod cli;
pub mod commands;
pub mod exit;
pub mod inputs;
pub mod pipeline_source;
pub mod progress;
pub mod report;

pub use exit::{Exit, Failure};
