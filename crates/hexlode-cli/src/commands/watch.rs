//! `hexlode watch`: runs a pipeline on each new or changed image in a folder.
//!
//! A debounced watcher reports changed paths. Each file waits until its size and modified time
//! stay the same for the settle time, then joins a bounded queue, and files leave the queue in
//! runs of at most `--batch` files. Every run delivers into the output folder by the rules of
//! `hexlode run`, never replacing files unless asked. A file is run once for each size and
//! modified time it has, which the session remembers and a state file keeps.

pub mod state;

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use hexlode_engine::events::ignore_events;
use hexlode_engine::{
    Engine, ItemFailure, ItemLimits, ItemWarning, Registry, RunLimits, RunOptions, RunStatus,
    SourceItem,
};
use hexlode_format::ValidPipeline;
use notify_debouncer_full::notify::{Config, RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, RecommendedCache, new_debouncer_opt};
use serde::Serialize;

use crate::cli::WatchArgs;
use crate::commands::run::{RunRequest, execute};
use crate::commands::validate::{missing_nodes, not_native};
use crate::custom_nodes::{COMMAND_LINE_HINT, Hub, prepare};
use crate::exit::{Exit, Failure};
use crate::inputs::{InputRules, MAX_DEPTH};
use crate::paths::resolve;
use crate::pipeline_source::read_pipeline;
use crate::report::{print_stderr, print_stdout, run_exit};
use state::{MAX_REMEMBERED, Remembered, Signature};

const MIB: u64 = 1024 * 1024;
/// How long the watcher gathers events for one path before it reports them.
pub const DEBOUNCE: Duration = Duration::from_millis(200);
/// The most files waiting to settle. Past it, a scan of the folder picks the rest up later.
pub const MAX_PENDING: usize = 100_000;
/// The most settled files waiting for a run.
pub const MAX_QUEUED: usize = 10_000;
/// The most watcher reports read between two checks of the waiting files.
const MAX_REPORTS_PER_TICK: usize = 1_024;

/// How a file ended in a run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FileStatus {
    /// It went through the pipeline without failing.
    Done,
    /// It failed at a node.
    Failed,
    /// It is not an image Hexlode takes.
    Refused,
    /// Its run was cancelled or ran out of time first.
    Stopped,
}

/// What happened to one file.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileResult {
    /// Its item name: its path inside the watched folder.
    pub name: String,
    /// Where it is.
    pub path: PathBuf,
    /// How it ended.
    pub status: FileStatus,
    /// The files delivered from it.
    pub outputs: Vec<PathBuf>,
    /// Why it was refused, as a stable code.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// Why it was refused, for people.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// Where it failed.
    pub failures: Vec<ItemFailure>,
    /// Warnings about it.
    pub warnings: Vec<ItemWarning>,
}

/// One line of `--json` output.
#[derive(Debug, Serialize)]
#[serde(
    tag = "type",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum WatchLine<'a> {
    /// Watching started.
    Watching {
        /// The pipeline's name.
        pipeline: &'a str,
        /// The watched folder.
        folder: &'a Path,
        /// The output folder.
        output: &'a Path,
        /// Whether folders inside it are watched.
        recursive: bool,
    },
    /// A file was run.
    File(&'a FileResult),
    /// Something failed after combining items, with no single file to blame.
    Failed(&'a ItemFailure),
    /// The output folder refused a file.
    Refused {
        /// The file's name in the output folder.
        name: &'a str,
        /// Why.
        reason: &'a str,
    },
    /// Watching stopped.
    Stopped {
        /// Files run in this session.
        files: usize,
        /// Files that failed or were refused.
        failed: usize,
    },
}

/// Which paths in the watched folder are run, and the names they get.
#[derive(Debug, Clone)]
pub struct FolderRules {
    root: PathBuf,
    recursive: bool,
    excluded: Vec<PathBuf>,
    inputs: InputRules,
}

impl FolderRules {
    /// Rules for a canonical folder, with canonical excluded folders inside it.
    pub fn new(root: PathBuf, recursive: bool, excluded: Vec<PathBuf>, inputs: InputRules) -> Self {
        Self {
            root,
            recursive,
            excluded,
            inputs,
        }
    }

    fn is_excluded(&self, path: &Path) -> bool {
        self.excluded.iter().any(|folder| path.starts_with(folder))
    }

    /// The path inside the folder, with `/` between segments, when the folder may hold it:
    /// not hidden, not excluded, not too deep, and at the top unless watching is recursive.
    fn relative(&self, path: &Path) -> Option<String> {
        let inside = path.strip_prefix(&self.root).ok()?;
        let mut parts = Vec::new();
        for component in inside.components() {
            let Component::Normal(part) = component else {
                return None;
            };
            let part = part.to_string_lossy();
            if part.starts_with('.') {
                return None;
            }
            parts.push(part.into_owned());
        }
        let deepest = if self.recursive { MAX_DEPTH + 1 } else { 1 };
        if parts.is_empty() || parts.len() > deepest || self.is_excluded(path) {
            return None;
        }
        Some(parts.join("/"))
    }

    /// The item name of a file the folder gives.
    pub fn name_of(&self, path: &Path) -> Option<String> {
        self.relative(path).filter(|name| self.inputs.takes(name))
    }

    /// Whether a changed path is a folder whose files the watch takes.
    fn walks(&self, path: &Path) -> bool {
        self.recursive && self.relative(path).is_some()
    }

    /// Whether `path` lies in the folder and no part of it below the folder is a link, so a file
    /// is never reached through a link to somewhere else.
    fn is_reached_without_links(&self, path: &Path) -> bool {
        let Ok(inside) = path.strip_prefix(&self.root) else {
            return false;
        };
        let mut current = self.root.clone();
        for component in inside.components() {
            let Component::Normal(part) = component else {
                return false;
            };
            current.push(part);
            let plain = fs::symlink_metadata(&current)
                .is_ok_and(|metadata| !metadata.file_type().is_symlink());
            if !plain {
                return false;
            }
        }
        true
    }

    /// Whether a settled file is still the regular file it was when it settled, reached without
    /// links. A file swapped for a link, or moved behind one, is not read.
    fn unchanged(&self, path: &Path, signature: Signature) -> bool {
        self.is_reached_without_links(path) && Signature::read(path) == Some(signature)
    }

    /// Every file the folder gives under `folder`, without following links, up to `limit`.
    /// Returns whether the walk ended early.
    pub fn scan(&self, folder: &Path, limit: usize, found: &mut Vec<(PathBuf, String)>) -> bool {
        let mut folders = vec![folder.to_path_buf()];
        while let Some(current) = folders.pop() {
            let Ok(entries) = fs::read_dir(&current) else {
                continue;
            };
            for entry in entries.flatten() {
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                let path = entry.path();
                if kind.is_dir() {
                    if self.walks(&path) {
                        folders.push(path);
                    }
                } else if kind.is_file()
                    && let Some(name) = self.name_of(&path)
                {
                    if found.len() >= limit {
                        return true;
                    }
                    found.push((path, name));
                }
            }
        }
        false
    }
}

struct Waiting {
    name: String,
    seen: Signature,
    since: Instant,
}

struct Ready {
    path: PathBuf,
    name: String,
    signature: Signature,
}

/// Files on their way from a watcher report to a run.
struct Intake {
    rules: FolderRules,
    settle: Duration,
    waiting: HashMap<PathBuf, Waiting>,
    queue: VecDeque<Ready>,
    /// Files that were in the folder when watching started, as they were then.
    baseline: HashMap<String, Signature>,
    done: Remembered,
    rescan: bool,
}

impl Intake {
    fn is_known(&self, name: &str, signature: Signature) -> bool {
        self.done.has(name, signature) || self.baseline.get(name) == Some(&signature)
    }

    /// Starts waiting for a file to settle. Returns false when too many files wait already.
    fn offer(&mut self, path: PathBuf, name: String, now: Instant) -> bool {
        if self.waiting.contains_key(&path) {
            return true;
        }
        if self.waiting.len() >= MAX_PENDING {
            return false;
        }
        if !self.rules.is_reached_without_links(&path) {
            return true;
        }
        let Some(seen) = Signature::read(&path) else {
            return true;
        };
        if self.is_known(&name, seen) {
            return true;
        }
        self.waiting.insert(
            path,
            Waiting {
                name,
                seen,
                since: now,
            },
        );
        true
    }

    fn take(&mut self, report: DebounceEventResult, now: Instant, out: &Output) {
        let events = match report {
            Ok(events) => events,
            Err(errors) => {
                for error in errors {
                    out.warn(&format!("the watcher reported: {error}"));
                }
                self.rescan = true;
                return;
            }
        };
        for event in events {
            if event.need_rescan() {
                self.rescan = true;
            }
            for path in &event.paths {
                // Links are never followed, so a link to a folder elsewhere is not walked.
                let is_folder = fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_dir());
                if is_folder && self.rules.walks(path) {
                    // A folder moved in brings its files without an event for each.
                    self.scan_into_waiting(path, now);
                } else if let Some(name) = self.rules.name_of(path)
                    && !self.offer(path.clone(), name, now)
                {
                    self.rescan = true;
                }
            }
        }
    }

    fn scan_into_waiting(&mut self, folder: &Path, now: Instant) {
        let room = MAX_PENDING.saturating_sub(self.waiting.len());
        let mut found = Vec::new();
        if self.rules.scan(folder, room, &mut found) {
            self.rescan = true;
        }
        for (path, name) in found {
            if !self.offer(path, name, now) {
                self.rescan = true;
            }
        }
    }

    /// Moves files whose size and modified time stayed the same for the settle time into the
    /// queue, in name order, while it has room.
    fn settle(&mut self, now: Instant) {
        let settle = self.settle;
        let rules = &self.rules;
        let mut ready: Vec<(String, PathBuf)> = Vec::new();
        self.waiting.retain(|path, waiting| {
            let signature = if rules.is_reached_without_links(path) {
                Signature::read(path)
            } else {
                None
            };
            match signature {
                None => false,
                Some(signature) if signature != waiting.seen => {
                    waiting.seen = signature;
                    waiting.since = now;
                    true
                }
                Some(_) if now.duration_since(waiting.since) >= settle => {
                    ready.push((waiting.name.clone(), path.clone()));
                    true
                }
                Some(_) => true,
            }
        });
        ready.sort_unstable();
        for (_, path) in ready {
            if self.queue.len() >= MAX_QUEUED {
                break;
            }
            if let Some(waiting) = self.waiting.remove(&path)
                && !self.is_known(&waiting.name, waiting.seen)
            {
                self.queue.push_back(Ready {
                    path,
                    name: waiting.name,
                    signature: waiting.seen,
                });
            }
        }
    }
}

/// Where lines go: JSON on stdout, words on stderr.
struct Output {
    json: bool,
    quiet: bool,
}

impl Output {
    fn line(&self, line: &WatchLine<'_>, words: impl FnOnce() -> Vec<String>) {
        if self.json
            && let Ok(text) = serde_json::to_string(line)
        {
            // A closed stdout must not stop the watch; Ctrl-C does.
            let _ = print_stdout(&text);
        }
        if !self.quiet {
            print_stderr(&words());
        }
    }

    fn warn(&self, text: &str) {
        print_stderr(&[format!("hexlode: {text}")]);
    }
}

/// Everything one session needs to run files.
struct Session {
    engine: Engine,
    pipeline: ValidPipeline,
    labels: HashMap<String, String>,
    output: PathBuf,
    args: RunSettings,
    cancel: Arc<AtomicBool>,
    files: usize,
    failed: usize,
    exit: Exit,
}

struct RunSettings {
    jobs: usize,
    memory: Option<u64>,
    timeout: Option<Duration>,
    overwrite: bool,
}

impl Session {
    fn label(&self, node_id: &str) -> String {
        self.labels.get(node_id).map_or_else(
            || node_id.to_owned(),
            |label| format!("{label} ({node_id})"),
        )
    }

    fn words(&self, result: &FileResult) -> Vec<String> {
        let mut lines = Vec::new();
        match result.status {
            FileStatus::Done => {
                let outputs: Vec<String> = result
                    .outputs
                    .iter()
                    .map(|path| {
                        path.strip_prefix(&self.output)
                            .unwrap_or(path)
                            .display()
                            .to_string()
                    })
                    .collect();
                let delivered = if outputs.is_empty() {
                    "nothing delivered".to_owned()
                } else {
                    outputs.join(", ")
                };
                lines.push(format!("done: {} -> {delivered}", result.name));
            }
            FileStatus::Refused => {
                let message = result
                    .message
                    .as_deref()
                    .unwrap_or("it is not an image Hexlode takes");
                lines.push(format!("refused: {}: {message}", result.name));
            }
            FileStatus::Stopped => lines.push(format!("stopped: {}", result.name)),
            FileStatus::Failed => {}
        }
        for failure in &result.failures {
            lines.push(format!(
                "failed: {} at {}: {}",
                result.name,
                self.label(&failure.node_id),
                failure.message
            ));
        }
        for warning in &result.warnings {
            lines.push(format!(
                "warning: {} at {}: {}",
                result.name,
                self.label(&warning.node_id),
                warning.message
            ));
        }
        lines
    }

    fn report(&mut self, result: &FileResult, out: &Output) {
        self.files += 1;
        if matches!(result.status, FileStatus::Failed | FileStatus::Refused) {
            self.failed += 1;
        }
        out.line(&WatchLine::File(result), || self.words(result));
    }

    /// Runs one batch and reports each file. Returns the files whose result is final, so the
    /// session remembers them.
    fn run(
        &mut self,
        batch: Vec<Ready>,
        out: &Output,
    ) -> Result<Vec<(String, Signature)>, Failure> {
        let limits = ItemLimits::default();
        let mut finished = Vec::new();
        let mut sources = Vec::new();
        let mut taken: Vec<Ready> = Vec::new();
        for file in batch {
            match SourceItem::from_path(&file.path, &file.name, &limits) {
                Ok(source) => {
                    sources.push(source);
                    taken.push(file);
                }
                Err(error) => {
                    let result = FileResult {
                        name: file.name.clone(),
                        path: file.path.clone(),
                        status: FileStatus::Refused,
                        outputs: Vec::new(),
                        code: Some(error.code),
                        message: Some(error.message),
                        failures: Vec::new(),
                        warnings: Vec::new(),
                    };
                    self.exit = self.exit.max(Exit::Input);
                    self.report(&result, out);
                    finished.push((file.name, file.signature));
                }
            }
        }
        if sources.is_empty() {
            return Ok(finished);
        }
        let options = RunOptions {
            jobs: self.args.jobs,
            memory_budget: self.args.memory,
            item_limits: limits,
            run_limits: RunLimits {
                timeout: self.args.timeout,
                ..RunLimits::default()
            },
            cancel: Arc::clone(&self.cancel),
        };
        let request = RunRequest {
            pipeline: &self.pipeline,
            sources: &sources,
            refused_inputs: Vec::new(),
            output: &self.output,
            overwrite: self.args.overwrite,
            options,
        };
        let summary = execute(&self.engine, request, &ignore_events)?;
        let report = &summary.report;
        let stopped = matches!(report.status, RunStatus::Cancelled | RunStatus::TimedOut);
        let exit = run_exit(report, &[]);
        // Stopping with Ctrl-C is how a watch ends, not a failure.
        if !(report.status == RunStatus::Cancelled && self.cancel.load(Ordering::SeqCst)) {
            self.exit = self.exit.max(exit);
        }
        for (index, file) in taken.into_iter().enumerate() {
            let failures: Vec<ItemFailure> = report
                .failures
                .iter()
                .filter(|failure| failure.source == Some(index))
                .cloned()
                .collect();
            let warnings: Vec<ItemWarning> = report
                .warnings
                .iter()
                .filter(|warning| warning.source == Some(index))
                .cloned()
                .collect();
            let outputs: Vec<PathBuf> = report
                .deliveries
                .iter()
                .flat_map(|delivery| {
                    let folder = delivery
                        .folder
                        .clone()
                        .unwrap_or_else(|| self.output.clone());
                    delivery
                        .files
                        .iter()
                        .filter(move |delivered| delivered.source == Some(index))
                        .map(move |delivered| folder.join(&delivered.name))
                })
                .collect();
            let status = match (failures.is_empty(), stopped && outputs.is_empty()) {
                (false, _) => FileStatus::Failed,
                (true, true) => FileStatus::Stopped,
                (true, false) => FileStatus::Done,
            };
            let result = FileResult {
                name: file.name.clone(),
                path: file.path,
                status,
                outputs,
                code: None,
                message: None,
                failures,
                warnings,
            };
            self.report(&result, out);
            if status != FileStatus::Stopped {
                finished.push((file.name, file.signature));
            }
        }
        for failure in report
            .failures
            .iter()
            .filter(|failure| failure.source.is_none())
        {
            out.line(&WatchLine::Failed(failure), || {
                vec![format!(
                    "failed: the combined items at {}: {}",
                    self.label(&failure.node_id),
                    failure.message
                )]
            });
        }
        for refused in report
            .deliveries
            .iter()
            .flat_map(|delivery| &delivery.refused)
        {
            let line = WatchLine::Refused {
                name: &refused.name,
                reason: &refused.reason,
            };
            out.line(&line, || {
                vec![format!("refused: {}: {}", refused.name, refused.reason)]
            });
        }
        if let Some(error) = &report.error {
            out.warn(&format!("the delivery failed: {error}"));
        }
        Ok(finished)
    }
}

/// Sets `stop` on the first Ctrl-C, which also cancels a run in progress. A second Ctrl-C ends
/// the process at once.
fn stop_on_interrupt(stop: &Arc<AtomicBool>) -> Result<(), Failure> {
    let stop = Arc::clone(stop);
    ctrlc::set_handler(move || {
        if stop.swap(true, Ordering::SeqCst) {
            std::process::exit(130);
        }
    })
    .map_err(|error| {
        Failure::new(
            Exit::Internal,
            "interrupt_failed",
            format!("Ctrl-C could not be set up to stop the watch: {error}"),
        )
    })
}

fn usage(code: &str, message: String) -> Failure {
    Failure::new(Exit::Usage, code, message)
}

/// The canonical watched folder, output folder and excluded folders. An output folder inside
/// the watched folder must be excluded, so the watch never runs its own outputs.
fn folders(args: &WatchArgs) -> Result<(PathBuf, PathBuf, Vec<PathBuf>), Failure> {
    let root = args.folder.canonicalize().map_err(|error| {
        Failure::new(
            Exit::Input,
            "folder_missing",
            format!("{} cannot be watched: {error}.", args.folder.display()),
        )
    })?;
    if !root.is_dir() {
        return Err(Failure::new(
            Exit::Input,
            "folder_missing",
            format!("{} is not a folder.", args.folder.display()),
        ));
    }
    let output = resolve(&args.output).map_err(|error| {
        Failure::new(
            Exit::Output,
            "output_failed",
            format!(
                "{} cannot be the output folder: {error}",
                args.output.display()
            ),
        )
    })?;
    let mut excluded = Vec::with_capacity(args.exclude.len());
    for folder in &args.exclude {
        let resolved = resolve(folder).map_err(|error| {
            usage(
                "exclude_invalid",
                format!("{} cannot be excluded: {error}", folder.display()),
            )
        })?;
        if resolved == root || !resolved.starts_with(&root) {
            return Err(usage(
                "exclude_invalid",
                format!(
                    "{} is not a folder inside the watched folder {}.",
                    folder.display(),
                    root.display()
                ),
            ));
        }
        excluded.push(resolved);
    }
    if output == root
        || (output.starts_with(&root) && !excluded.iter().any(|folder| output.starts_with(folder)))
    {
        return Err(usage(
            "output_inside_folder",
            format!(
                "The output folder {} is inside the watched folder, so the watch would run its own \
                 outputs. Choose another output folder, or exclude it with --exclude {}.",
                output.display(),
                args.output.display()
            ),
        ));
    }
    Ok((root, output, excluded))
}

fn node_labels(pipeline: &ValidPipeline) -> HashMap<String, String> {
    pipeline
        .file
        .pipeline
        .nodes
        .iter()
        .zip(&pipeline.settings)
        .map(|(node, settings)| (node.id.clone(), settings.info().label.to_owned()))
        .collect()
}

/// Watches the folder until Ctrl-C.
pub fn command(args: &WatchArgs) -> Result<Exit, Failure> {
    let pipeline = read_pipeline(&args.pipeline)?;
    let missing = missing_nodes(&pipeline, &Registry::builtin());
    if !missing.is_empty() {
        return Err(not_native(&missing));
    }
    // Custom nodes are loaded once, before watching starts, and serve every run of the session.
    let hub = Hub::from_option(args.custom.hub.as_deref())?;
    let registry = prepare(
        &pipeline,
        &args.custom.custom_nodes,
        hub.as_ref(),
        COMMAND_LINE_HINT,
    )?;
    let engine = Engine::new(registry);
    let (root, output, excluded) = folders(args)?;
    let inputs = InputRules::new(&args.globs, None, usize::MAX)?;
    let rules = FolderRules::new(root.clone(), args.recursive, excluded, inputs);
    let done = match &args.state {
        Some(path) => Remembered::load(path, &root)?,
        None => Remembered::default(),
    };
    let stop = Arc::new(AtomicBool::new(false));
    stop_on_interrupt(&stop)?;
    let out = Output {
        json: args.json,
        quiet: args.quiet,
    };

    let (sender, receiver) = mpsc::channel::<DebounceEventResult>();
    // Links are not followed, so a link inside the folder never adds a folder elsewhere to the
    // watch.
    let config = Config::default().with_follow_symlinks(false);
    let mut watcher = new_debouncer_opt::<_, RecommendedWatcher, RecommendedCache>(
        DEBOUNCE,
        None,
        sender,
        RecommendedCache::new(),
        config,
    )
    .map_err(|error| {
        Failure::new(
            Exit::Internal,
            "watch_failed",
            format!("The folder cannot be watched: {error}"),
        )
    })?;
    let mode = if args.recursive {
        RecursiveMode::Recursive
    } else {
        RecursiveMode::NonRecursive
    };
    watcher.watch(&root, mode).map_err(|error| {
        Failure::new(
            Exit::Input,
            "watch_failed",
            format!("{} cannot be watched: {error}", root.display()),
        )
    })?;

    let settle = Duration::from_millis(args.settle);
    let mut intake = Intake {
        rules,
        settle,
        waiting: HashMap::new(),
        queue: VecDeque::new(),
        baseline: HashMap::new(),
        done,
        rescan: false,
    };
    // Files already there are left alone unless asked for. The watcher is running first, so a
    // file that lands during this scan is either in the baseline as it is, or changes after it.
    let mut existing = Vec::new();
    if intake.rules.scan(&root, MAX_REMEMBERED, &mut existing) {
        out.warn(&format!(
            "the folder holds more than {MAX_REMEMBERED} files; only the first are tracked."
        ));
    }
    let now = Instant::now();
    for (path, name) in existing {
        if args.existing {
            if !intake.offer(path, name, now) {
                intake.rescan = true;
            }
        } else if let Some(signature) = Signature::read(&path) {
            intake.baseline.insert(name, signature);
        }
    }

    let mut session = Session {
        labels: node_labels(&pipeline),
        engine,
        pipeline,
        output: output.clone(),
        args: RunSettings {
            jobs: usize::from(args.jobs),
            memory: args.memory.map(|megabytes| megabytes * MIB),
            timeout: args.timeout.map(Duration::from_secs),
            overwrite: args.overwrite,
        },
        cancel: Arc::clone(&stop),
        files: 0,
        failed: 0,
        exit: Exit::Ok,
    };
    let watching = WatchLine::Watching {
        pipeline: &session.pipeline.file.name,
        folder: &root,
        output: &output,
        recursive: args.recursive,
    };
    out.line(&watching, || {
        vec![format!(
            "Watching {} for {}, delivering into {}. Press Ctrl-C to stop.",
            root.display(),
            session.pipeline.file.name,
            output.display()
        )]
    });

    let result = watch_loop(&mut intake, &mut session, &receiver, args, &stop, &out);
    // Stops the watcher thread before the last lines are printed.
    watcher.stop();
    save_state(args, &intake.done, &root, &out);
    let stopped = WatchLine::Stopped {
        files: session.files,
        failed: session.failed,
    };
    out.line(&stopped, || {
        vec![format!(
            "Stopped watching after {} files, {} failed or refused.",
            session.files, session.failed
        )]
    });
    result.map(|()| session.exit)
}

fn save_state(args: &WatchArgs, done: &Remembered, root: &Path, out: &Output) {
    if let Some(path) = &args.state
        && let Err(error) = done.save(path, root)
    {
        out.warn(&format!(
            "the state file {} could not be written: {error}",
            path.display()
        ));
    }
}

fn watch_loop(
    intake: &mut Intake,
    session: &mut Session,
    receiver: &Receiver<DebounceEventResult>,
    args: &WatchArgs,
    stop: &AtomicBool,
    out: &Output,
) -> Result<(), Failure> {
    let tick = Duration::from_millis((args.settle / 4).clamp(50, 250));
    let batch = usize::from(args.batch);
    let mut full_warned = false;
    while !stop.load(Ordering::SeqCst) {
        match receiver.recv_timeout(tick) {
            Ok(report) => intake.take(report, Instant::now(), out),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                return Err(Failure::new(
                    Exit::Internal,
                    "watch_failed",
                    "The watcher stopped.",
                ));
            }
        }
        for report in receiver.try_iter().take(MAX_REPORTS_PER_TICK) {
            intake.take(report, Instant::now(), out);
        }
        if intake.rescan && intake.waiting.len() < MAX_PENDING {
            intake.rescan = false;
            let root = intake.rules.root.clone();
            intake.scan_into_waiting(&root, Instant::now());
        }
        intake.settle(Instant::now());
        while !intake.queue.is_empty() && !stop.load(Ordering::SeqCst) {
            let count = batch.min(intake.queue.len());
            let mut files: Vec<Ready> = intake.queue.drain(..count).collect();
            // A file changed or replaced by a link since it settled waits for its next event.
            files.retain(|file| intake.rules.unchanged(&file.path, file.signature));
            if files.is_empty() {
                continue;
            }
            let finished = session.run(files, out)?;
            for (name, signature) in finished {
                intake.done.record(&name, signature);
            }
            if intake.done.is_full() && !full_warned {
                full_warned = true;
                out.warn(&format!(
                    "more than {MAX_REMEMBERED} files were run; new ones are no longer remembered."
                ));
            }
            save_state(args, &intake.done, &intake.rules.root, out);
        }
    }
    Ok(())
}

/// The files of a folder with their names, for tests and callers that list before watching.
pub fn list(rules: &FolderRules) -> BTreeMap<String, PathBuf> {
    let mut found = Vec::new();
    rules.scan(&rules.root, MAX_REMEMBERED, &mut found);
    found.into_iter().map(|(path, name)| (name, path)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree() -> (tempfile::TempDir, PathBuf) {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().canonicalize().unwrap();
        for file in [
            "a.png",
            "notes.txt",
            ".hidden.png",
            "2024/b.jpg",
            "done/c.png",
            ".cache/d.png",
        ] {
            let path = root.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"x").unwrap();
        }
        (folder, root)
    }

    fn rules(root: &Path, recursive: bool) -> FolderRules {
        let inputs = InputRules::new(&[], None, usize::MAX).unwrap();
        FolderRules::new(
            root.to_path_buf(),
            recursive,
            vec![root.join("done")],
            inputs,
        )
    }

    #[test]
    fn folders_give_images_outside_hidden_and_excluded_folders() {
        let (_folder, root) = tree();
        let names: Vec<String> = list(&rules(&root, true)).into_keys().collect();
        assert_eq!(names, ["2024/b.jpg", "a.png"]);
        let names: Vec<String> = list(&rules(&root, false)).into_keys().collect();
        assert_eq!(names, ["a.png"]);
    }

    #[test]
    fn names_are_paths_inside_the_folder() {
        let (_folder, root) = tree();
        let rules = rules(&root, true);
        assert_eq!(
            rules.name_of(&root.join("2024/b.jpg")).as_deref(),
            Some("2024/b.jpg")
        );
        assert_eq!(rules.name_of(&root.join("done/c.png")), None);
        assert_eq!(rules.name_of(&root.join(".cache/d.png")), None);
        assert_eq!(rules.name_of(&root.join("notes.txt")), None);
        assert_eq!(rules.name_of(Path::new("/elsewhere/a.png")), None);
        assert_eq!(rules.name_of(&root), None);
    }

    #[test]
    fn files_wait_until_they_stop_changing_and_run_once() {
        let (_folder, root) = tree();
        let mut intake = Intake {
            rules: rules(&root, true),
            settle: Duration::from_millis(100),
            waiting: HashMap::new(),
            queue: VecDeque::new(),
            baseline: HashMap::new(),
            done: Remembered::default(),
            rescan: false,
        };
        let start = Instant::now();
        let path = root.join("a.png");
        assert!(intake.offer(path.clone(), "a.png".to_owned(), start));
        intake.settle(start + Duration::from_millis(50));
        assert!(intake.queue.is_empty());
        // A write restarts the wait.
        fs::write(&path, b"xyz").unwrap();
        intake.settle(start + Duration::from_millis(120));
        assert!(intake.queue.is_empty());
        intake.settle(start + Duration::from_millis(400));
        assert_eq!(intake.queue.len(), 1);
        let ready = intake.queue.pop_front().unwrap();
        assert_eq!((ready.name.as_str(), ready.signature.size), ("a.png", 3));
        intake.done.record(&ready.name, ready.signature);
        // The same file, unchanged, is not run again.
        assert!(intake.offer(path, "a.png".to_owned(), start));
        assert!(intake.waiting.is_empty());
    }

    #[test]
    fn files_in_the_baseline_wait_for_a_change() {
        let (_folder, root) = tree();
        let path = root.join("a.png");
        let mut intake = Intake {
            rules: rules(&root, true),
            settle: Duration::from_millis(100),
            waiting: HashMap::new(),
            queue: VecDeque::new(),
            baseline: HashMap::from([("a.png".to_owned(), Signature::read(&path).unwrap())]),
            done: Remembered::default(),
            rescan: false,
        };
        assert!(intake.offer(path.clone(), "a.png".to_owned(), Instant::now()));
        assert!(intake.waiting.is_empty());
        fs::write(&path, b"changed").unwrap();
        assert!(intake.offer(path, "a.png".to_owned(), Instant::now()));
        assert_eq!(intake.waiting.len(), 1);
    }

    fn intake(root: &Path) -> Intake {
        Intake {
            rules: rules(root, true),
            settle: Duration::from_millis(100),
            waiting: HashMap::new(),
            queue: VecDeque::new(),
            baseline: HashMap::new(),
            done: Remembered::default(),
            rescan: false,
        }
    }

    #[cfg(unix)]
    #[test]
    fn files_behind_a_link_in_the_folder_are_not_taken() {
        let (_folder, root) = tree();
        let elsewhere = tempfile::tempdir().unwrap();
        fs::write(elsewhere.path().join("secret.png"), b"x").unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), root.join("linked")).unwrap();
        std::os::unix::fs::symlink(elsewhere.path().join("secret.png"), root.join("link.png"))
            .unwrap();
        let mut intake = intake(&root);
        let now = Instant::now();
        assert!(intake.offer(
            root.join("linked/secret.png"),
            "linked/secret.png".to_owned(),
            now
        ));
        assert!(intake.offer(root.join("link.png"), "link.png".to_owned(), now));
        assert!(intake.waiting.is_empty());
        let names: Vec<String> = list(&intake.rules).into_keys().collect();
        assert_eq!(names, ["2024/b.jpg", "a.png"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_settled_file_swapped_for_a_link_is_not_read() {
        let (_folder, root) = tree();
        let elsewhere = tempfile::tempdir().unwrap();
        let secret = elsewhere.path().join("secret.png");
        fs::write(&secret, b"x").unwrap();
        let mut intake = intake(&root);
        let start = Instant::now();
        let path = root.join("a.png");
        assert!(intake.offer(path.clone(), "a.png".to_owned(), start));
        intake.settle(start + Duration::from_millis(400));
        let ready = intake.queue.pop_front().unwrap();
        assert!(intake.rules.unchanged(&ready.path, ready.signature));
        fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink(&secret, &path).unwrap();
        assert!(!intake.rules.unchanged(&ready.path, ready.signature));
    }

    #[cfg(unix)]
    #[test]
    fn a_settled_file_moved_behind_a_linked_folder_is_not_read() {
        let (_folder, root) = tree();
        let path = root.join("2024/b.jpg");
        let mut intake = intake(&root);
        let start = Instant::now();
        assert!(intake.offer(path.clone(), "2024/b.jpg".to_owned(), start));
        intake.settle(start + Duration::from_millis(400));
        let ready = intake.queue.pop_front().unwrap();
        // The same size and modified time elsewhere, so only the link gives the swap away.
        let elsewhere = tempfile::tempdir().unwrap();
        let copy = elsewhere.path().join("b.jpg");
        fs::write(&copy, b"x").unwrap();
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        fs::File::options()
            .write(true)
            .open(&copy)
            .unwrap()
            .set_modified(modified)
            .unwrap();
        assert_eq!(Signature::read(&copy), Some(ready.signature));
        fs::remove_dir_all(root.join("2024")).unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), root.join("2024")).unwrap();
        assert!(!intake.rules.unchanged(&ready.path, ready.signature));
    }

    #[test]
    fn json_lines_name_their_type() {
        let result = FileResult {
            name: "a.png".to_owned(),
            path: PathBuf::from("/in/a.png"),
            status: FileStatus::Done,
            outputs: vec![PathBuf::from("/out/a.webp")],
            code: None,
            message: None,
            failures: Vec::new(),
            warnings: Vec::new(),
        };
        let json = serde_json::to_value(WatchLine::File(&result)).unwrap();
        assert_eq!(json["type"], "file");
        assert_eq!(json["status"], "done");
        assert_eq!(json["outputs"][0], "/out/a.webp");
        assert!(json.get("code").is_none());
        let json = serde_json::to_value(WatchLine::Stopped {
            files: 2,
            failed: 1,
        })
        .unwrap();
        assert_eq!(
            (json["type"].as_str(), json["files"].as_u64()),
            (Some("stopped"), Some(2))
        );
    }
}
