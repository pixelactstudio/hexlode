//! `hexlode run`: runs a pipeline over local files and delivers into a folder.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use hexlode_engine::custom::missing_custom_nodes;
use hexlode_engine::limits::MAX_SOURCES;
use hexlode_engine::{
    DirectoryOptions, DirectoryOutput, Engine, ItemLimits, Registry, RunError, RunEvent, RunLimits,
    RunOptions, SourceItem,
};
use hexlode_format::ValidPipeline;

use crate::cli::RunArgs;
use crate::commands::validate::{missing_nodes, not_native};
use crate::custom_nodes::{COMMAND_LINE_HINT, Hub, missing_failure, prepare};
use crate::exit::{Exit, Failure};
use crate::inputs::{InputFile, InputRules, collect};
use crate::pipeline_source::read_pipeline;
use crate::progress::{Progress, ProgressMode};
use crate::report::{RefusedInput, RunSummary, print_json, print_stderr, run_exit, run_lines};

const MIB: u64 = 1024 * 1024;

/// A run, ready to start.
pub struct RunRequest<'a> {
    /// The pipeline.
    pub pipeline: &'a ValidPipeline,
    /// The checked sources, from [`check_sources`].
    pub sources: &'a [SourceItem],
    /// The inputs [`check_sources`] refused. They go into the summary and its exit code.
    pub refused_inputs: Vec<RefusedInput>,
    /// The folder to deliver into.
    pub output: &'a Path,
    /// Replace files that already exist there.
    pub overwrite: bool,
    /// Threads, memory, limits and the cancel flag.
    pub options: RunOptions,
}

/// Checks each file, refusing those that are not images Hexlode takes.
pub fn check_sources(
    files: &[InputFile],
    limits: &ItemLimits,
) -> (Vec<SourceItem>, Vec<RefusedInput>) {
    let mut sources = Vec::with_capacity(files.len());
    let mut refused = Vec::new();
    for file in files {
        match SourceItem::from_path(&file.path, &file.name, limits) {
            Ok(source) => sources.push(source),
            Err(error) => refused.push(RefusedInput {
                name: file.name.clone(),
                path: file.path.clone(),
                code: error.code,
                message: error.message,
            }),
        }
    }
    (sources, refused)
}

/// Judges the canonical folder an output store opened, before anything is delivered into it.
pub type OutputCheck<'a> = &'a dyn Fn(&Path) -> Result<(), Failure>;

/// Runs a pipeline over checked sources and delivers into a folder, sending every event to
/// `events`. Node types this build cannot run, and custom nodes without their module in the
/// engine's registry, are refused before anything is written.
pub fn execute(
    engine: &Engine,
    request: RunRequest<'_>,
    events: &(dyn Fn(&RunEvent) + Send + Sync),
) -> Result<RunSummary, Failure> {
    execute_checked(engine, request, events, &|_| Ok(()))
}

/// Opens the output store, then lets `check` judge the folder it resolved to. The store resolves
/// the folder again, so a link put in its way after the caller checked it is caught here. A
/// refused store is dropped, which removes its staging folder.
fn open_store(
    output: &Path,
    options: DirectoryOptions,
    check: OutputCheck<'_>,
) -> Result<DirectoryOutput, Failure> {
    let store = DirectoryOutput::create(output, options)
        .map_err(|error| Failure::new(Exit::Output, "output_failed", error.message))?;
    check(store.root())?;
    Ok(store)
}

/// Like [`execute`], with `check` judging the folder the output store opened before the run
/// starts, as the MCP server does with its allowed folders.
pub fn execute_checked(
    engine: &Engine,
    request: RunRequest<'_>,
    events: &(dyn Fn(&RunEvent) + Send + Sync),
    check: OutputCheck<'_>,
) -> Result<RunSummary, Failure> {
    let missing = missing_nodes(request.pipeline, engine.registry());
    if !missing.is_empty() {
        return Err(not_native(&missing));
    }
    let missing = missing_custom_nodes(request.pipeline, engine.registry());
    if !missing.is_empty() {
        return Err(missing_failure(&missing, ""));
    }
    let RunRequest {
        pipeline,
        sources,
        refused_inputs,
        output,
        overwrite,
        options,
    } = request;
    if sources.is_empty() {
        let message = match refused_inputs.first() {
            Some(first) => format!(
                "None of the inputs is an image Hexlode takes. {}: {}",
                first.path.display(),
                first.message
            ),
            None => "There are no images to run.".to_owned(),
        };
        return Err(Failure::new(Exit::Input, "no_images", message));
    }
    let outputs = pipeline
        .settings
        .iter()
        .filter(|settings| settings.info().delivers)
        .count();
    let store = open_store(
        output,
        DirectoryOptions {
            overwrite,
            folder_per_node: outputs > 1,
        },
        check,
    )?;
    let report = engine
        .run(pipeline, sources, &store, &options, events)
        .map_err(|error| match error {
            RunError::TooManySources { max, .. } => Failure::new(
                Exit::Input,
                "too_many_inputs",
                format!("A run takes at most {max} files."),
            ),
            RunError::Threads(message) => Failure::new(Exit::Internal, "threads_failed", message),
            RunError::MissingCustomNodes(missing) => missing_failure(&missing, ""),
        })?;
    // Dropping the store removes its staging folder.
    drop(store);
    let exit = run_exit(&report, &refused_inputs);
    Ok(RunSummary {
        pipeline: pipeline.file.name.clone(),
        exit,
        exit_code: exit.code(),
        inputs: sources.len(),
        refused_inputs,
        report,
    })
}

/// Sets `cancel` on the first Ctrl-C, so the run stops cleanly and removes its staging folder.
/// A second Ctrl-C ends the process at once.
fn stop_on_interrupt(cancel: &Arc<AtomicBool>) {
    let cancel = Arc::clone(cancel);
    let installed = ctrlc::set_handler(move || {
        if cancel.swap(true, Ordering::SeqCst) {
            std::process::exit(130);
        }
    });
    if let Err(error) = installed {
        print_stderr(&[format!(
            "hexlode: Ctrl-C will not stop the run cleanly: {error}"
        )]);
    }
}

fn canonical(path: &Path) -> Option<PathBuf> {
    path.canonicalize().ok()
}

/// Runs the command line's pipeline.
pub fn command(args: &RunArgs) -> Result<Exit, Failure> {
    let pipeline = read_pipeline(&args.pipeline)?;
    let missing = missing_nodes(&pipeline, &Registry::builtin());
    if !missing.is_empty() {
        return Err(not_native(&missing));
    }
    let hub = Hub::from_option(args.custom.hub.as_deref())?;
    let registry = prepare(
        &pipeline,
        &args.custom.custom_nodes,
        hub.as_ref(),
        COMMAND_LINE_HINT,
    )?;
    let engine = Engine::new(registry);
    let rules = InputRules::new(&args.globs, canonical(&args.output), MAX_SOURCES)?;
    let files = collect(&args.inputs, &rules)?;
    let cancel = Arc::new(AtomicBool::new(false));
    stop_on_interrupt(&cancel);
    let options = RunOptions {
        jobs: usize::from(args.jobs),
        memory_budget: args.memory.map(|megabytes| megabytes * MIB),
        item_limits: ItemLimits::default(),
        run_limits: RunLimits {
            timeout: args.timeout.map(Duration::from_secs),
            ..RunLimits::default()
        },
        cancel,
    };
    let mode = if args.quiet {
        ProgressMode::Quiet
    } else if args.events {
        ProgressMode::Events
    } else {
        ProgressMode::People
    };
    let (sources, refused_inputs) = check_sources(&files, &options.item_limits);
    // Events name sources by their index among the sources that passed their checks.
    let names: Vec<String> = sources
        .iter()
        .map(|source| source.name().to_owned())
        .collect();
    let progress = Progress::stderr(mode, &pipeline, names);
    let request = RunRequest {
        pipeline: &pipeline,
        sources: &sources,
        refused_inputs,
        output: &args.output,
        overwrite: args.overwrite,
        options,
    };
    let summary = execute(&engine, request, &|event: &RunEvent| {
        progress.observe(event);
    })?;
    progress.finish();
    if args.json {
        print_json(&summary)?;
    }
    if !args.quiet || summary.exit != Exit::Ok {
        print_stderr(&run_lines(&summary));
    }
    Ok(summary.exit)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inside(allowed: &Path) -> impl Fn(&Path) -> Result<(), Failure> + '_ {
        move |root: &Path| {
            if root.starts_with(allowed) {
                Ok(())
            } else {
                Err(Failure::new(Exit::Usage, "path_not_allowed", "outside"))
            }
        }
    }

    #[test]
    fn the_store_opens_a_folder_the_check_accepts() {
        let allowed = tempfile::tempdir().unwrap();
        let canonical = allowed.path().canonicalize().unwrap();
        let check = inside(&canonical);
        let store = open_store(
            &allowed.path().join("out"),
            DirectoryOptions::default(),
            &check,
        )
        .unwrap();
        assert_eq!(store.root(), canonical.join("out"));
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_that_resolves_elsewhere_is_refused_and_left_empty() {
        let allowed = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let canonical = allowed.path().canonicalize().unwrap();
        // The folder was checked, then swapped for a link to somewhere else.
        let output = allowed.path().join("out");
        std::os::unix::fs::symlink(other.path(), &output).unwrap();
        let check = inside(&canonical);
        let failure = open_store(&output, DirectoryOptions::default(), &check)
            .err()
            .unwrap();
        assert_eq!(failure.code, "path_not_allowed");
        assert_eq!(std::fs::read_dir(other.path()).unwrap().count(), 0);
    }
}
