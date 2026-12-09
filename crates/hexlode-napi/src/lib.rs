//! The Node-API binding the Hexlode API runs pipelines through.
//!
//! It exports two functions to JavaScript:
//!
//! - `runPipeline(pipelineJson, files, options, customNodes?)` checks its arguments, then runs the
//!   pipeline on the libuv thread pool and resolves with the delivered files, the warnings and the
//!   failures. `customNodes` holds `{ sha256, bytes }` for the custom node modules the pipeline
//!   needs; each module's bytes must hash to its SHA-256.
//! - `nodes()` lists the node types the native engine runs, then `custom`.
//!
//! Every argument is checked here again, whatever the caller already checked: counts, sizes,
//! names, numbers and the pipeline itself. A refusal rejects with an `Error` whose message starts
//! with a stable code from [`codes`], then `: ` and a sentence for people. No panic crosses into
//! Node: the run is wrapped in `catch_unwind` and a panic rejects with the code `internal`.
//!
//! The checks and the runner are plain Rust in [`boundary`] and [`runner`], so their tests run
//! without Node. The Node glue is the `node` feature.

pub mod boundary;
pub mod runner;

// The Node glue only registers its exports outside test builds, so a test build would find it
// unused. Nothing in it is tested without Node, so test builds leave it out.
#[cfg(all(feature = "node", not(test)))]
mod node;

pub use boundary::{
    BoundaryError, CheckedOptions, InputFile, ModuleFile, RawOptions, check_files, check_modules,
    check_options, check_pipeline_size, codes,
};
pub use runner::{Issue, OutputFile, RunOutcome, native_node_types, run};
