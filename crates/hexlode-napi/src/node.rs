//! The functions Node calls. napi-derive generates the unsafe Node-API glue around them, so this
//! module allows `unsafe_code` for that generated code; everything written here is safe Rust.
//!
//! `runPipeline` checks its arguments and copies the files' and the custom node modules' bytes on
//! the JavaScript thread, then runs on the libuv thread pool. A panic there is caught and rejects the promise, because
//! unwinding into Node would abort the process.
#![allow(unsafe_code)]
// napi passes arguments by value; the generated glue owns them either way.
#![allow(clippy::needless_pass_by_value)]

use std::panic::{AssertUnwindSafe, catch_unwind};

use napi::bindgen_prelude::{AsyncTask, Buffer};
use napi::{Env, Error, Result, Status, Task};
use napi_derive::napi;

use crate::boundary::{
    BoundaryError, CheckedOptions, InputFile, ModuleFile, RawOptions, check_files, check_modules,
    check_options, check_pipeline_size, codes,
};
use crate::runner::{self, Issue, RunOutcome};

/// A file to run: its relative name and its bytes.
#[napi(object)]
pub struct RunFile {
    /// Its relative path, such as `trip/beach.jpg`.
    pub name: String,
    /// Its bytes.
    pub bytes: Buffer,
}

/// A custom node module the pipeline needs: the SHA-256 of its bytes and the bytes.
#[napi(object)]
pub struct RunCustomNode {
    /// The SHA-256 of its bytes, in lowercase hex, as the pipeline's `requires.customNodes` lists
    /// it. The bytes must hash to it.
    pub sha256: String,
    /// Its bytes: a WebAssembly module.
    pub bytes: Buffer,
}

/// How the run uses the machine. Every value must be a whole number within the binding's ceilings.
#[napi(object)]
pub struct RunPipelineOptions {
    /// Worker threads.
    pub jobs: f64,
    /// The memory budget, in bytes.
    pub memory_bytes: f64,
    /// The time limit, in milliseconds.
    pub timeout_ms: f64,
    /// The most pixels one image may have.
    pub max_pixels: f64,
}

/// A delivered file.
#[napi(object)]
pub struct RunOutput {
    /// Its path in the results.
    pub path: String,
    /// Its bytes.
    pub bytes: Buffer,
    /// Its format, such as `webp`.
    pub format: String,
}

/// A warning or failure of one item at one node.
#[napi(object)]
pub struct RunIssue {
    /// The node.
    pub node_id: String,
    /// The index of the file it came from.
    pub source: Option<u32>,
    /// That file's name.
    pub name: Option<String>,
    /// A stable code.
    pub code: String,
    /// What happened.
    pub message: String,
}

/// What a run produced.
#[napi(object)]
pub struct RunResult {
    /// `complete`, `timed-out`, `cancelled` or `failed`.
    pub status: String,
    /// How long the run took, in milliseconds.
    pub elapsed_ms: f64,
    /// The delivered files.
    pub outputs: Vec<RunOutput>,
    /// Every warning.
    pub warnings: Vec<RunIssue>,
    /// Every item that failed at a node.
    pub failures: Vec<RunIssue>,
}

fn to_js_error(error: &BoundaryError) -> Error {
    let status = if error.code == codes::INTERNAL {
        Status::GenericFailure
    } else {
        Status::InvalidArg
    };
    Error::new(status, error.to_string())
}

fn panicked() -> Error {
    Error::new(
        Status::GenericFailure,
        BoundaryError::new(codes::INTERNAL, "The native engine stopped unexpectedly.").to_string(),
    )
}

fn to_js_issue(issue: Issue) -> RunIssue {
    RunIssue {
        node_id: issue.node_id,
        source: issue.source,
        name: issue.name,
        code: issue.code,
        message: issue.message,
    }
}

/// A checked run, waiting for a thread of the libuv pool.
pub struct RunPipelineTask {
    pipeline_json: String,
    files: Vec<InputFile>,
    modules: Vec<ModuleFile>,
    options: CheckedOptions,
}

#[napi]
impl Task for RunPipelineTask {
    type Output = RunOutcome;
    type JsValue = RunResult;

    fn compute(&mut self) -> Result<Self::Output> {
        let pipeline_json = std::mem::take(&mut self.pipeline_json);
        let files = std::mem::take(&mut self.files);
        let modules = std::mem::take(&mut self.modules);
        let options = self.options;
        match catch_unwind(AssertUnwindSafe(move || {
            runner::run(&pipeline_json, files, modules, &options)
        })) {
            Ok(Ok(outcome)) => Ok(outcome),
            Ok(Err(error)) => Err(to_js_error(&error)),
            Err(_) => Err(panicked()),
        }
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(RunResult {
            status: output.status.to_owned(),
            elapsed_ms: output.elapsed_ms,
            outputs: output
                .outputs
                .into_iter()
                .map(|file| RunOutput {
                    path: file.path,
                    bytes: Buffer::from(file.bytes),
                    format: file.format,
                })
                .collect(),
            warnings: output.warnings.into_iter().map(to_js_issue).collect(),
            failures: output.failures.into_iter().map(to_js_issue).collect(),
        })
    }
}

fn prepare(
    pipeline_json: String,
    files: Vec<RunFile>,
    custom_nodes: Vec<RunCustomNode>,
    options: &RunPipelineOptions,
) -> std::result::Result<RunPipelineTask, BoundaryError> {
    let options = check_options(&RawOptions {
        jobs: options.jobs,
        memory_bytes: options.memory_bytes,
        timeout_ms: options.timeout_ms,
        max_pixels: options.max_pixels,
    })?;
    check_pipeline_size(pipeline_json.len())?;
    check_files(
        files
            .iter()
            .map(|file| (file.name.as_str(), file.bytes.len())),
    )?;
    check_modules(
        custom_nodes
            .iter()
            .map(|module| (module.sha256.as_str(), module.bytes.len())),
    )?;
    // The bytes are copied, so the run never reads memory JavaScript owns.
    let files = files
        .into_iter()
        .map(|file| InputFile {
            bytes: file.bytes.to_vec(),
            name: file.name,
        })
        .collect();
    let modules = custom_nodes
        .into_iter()
        .map(|module| ModuleFile {
            bytes: module.bytes.to_vec(),
            sha256: module.sha256,
        })
        .collect();
    Ok(RunPipelineTask {
        pipeline_json,
        files,
        modules,
        options,
    })
}

/// Runs a pipeline over files on the libuv thread pool, with the custom node modules it needs.
/// Rejects with `<code>: <message>` when the options, the files, the modules or the pipeline are
/// refused.
#[napi]
pub fn run_pipeline(
    pipeline_json: String,
    files: Vec<RunFile>,
    options: RunPipelineOptions,
    custom_nodes: Option<Vec<RunCustomNode>>,
) -> Result<AsyncTask<RunPipelineTask>> {
    let custom_nodes = custom_nodes.unwrap_or_default();
    match catch_unwind(AssertUnwindSafe(move || {
        prepare(pipeline_json, files, custom_nodes, &options)
    })) {
        Ok(Ok(task)) => Ok(AsyncTask::new(task)),
        Ok(Err(error)) => Err(to_js_error(&error)),
        Err(_) => Err(panicked()),
    }
}

/// The node types the native engine runs, in catalogue order.
#[napi]
pub fn nodes() -> Result<Vec<String>> {
    catch_unwind(runner::native_node_types).map_err(|_| panicked())
}
