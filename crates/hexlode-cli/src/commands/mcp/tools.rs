//! The tools `hexlode mcp` serves, as plain functions from JSON arguments to JSON results. They
//! know nothing of the protocol, so they are tested without a client.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use hexlode_engine::events::ignore_events;
use hexlode_engine::{
    Engine, ItemFailure, ItemLimits, ItemWarning, Registry, RunLimits, RunOptions,
};
use hexlode_format::constants::{MAX_CUSTOM_NODES, MAX_PIPELINE_FILE_BYTES};
use hexlode_format::{NodeSettings, PipelineFile, ValidPipeline, decode_link};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::roots::AllowedRoots;
use crate::commands::inspect::inspect_path;
use crate::commands::nodes::{NodeRow, rows};
use crate::commands::run::{RunRequest, check_sources, execute_checked};
use crate::commands::validate::{check, missing_nodes, not_native};
use crate::custom_nodes::{Gathered, Hub, gather, prepare};
use crate::exit::{Exit, Failure};
use crate::inputs::{InputRules, collect};
use crate::pipeline_source::refused;
use crate::report::RefusedInput;

/// The most paths one `run_pipeline` call names.
pub const MAX_INPUT_PATHS: usize = 1_000;
/// The most files one `run_pipeline` call runs, after folders are read.
pub const MAX_RUN_FILES: usize = 1_000;
/// The most patterns one `run_pipeline` call gives, and the longest one in bytes.
pub const MAX_GLOBS: usize = 64;
/// The longest pattern, in bytes.
pub const MAX_GLOB_BYTES: usize = 1024;
/// The memory one run may plan to hold at once.
pub const RUN_MEMORY_BUDGET: u64 = 2 * 1024 * 1024 * 1024;
/// What the tools tell agents that did not give a custom node's module.
const MISSING_MODULE_HINT: &str =
    "Pass its .wasm file in customNodes, or start the server with --hub to download it.";

/// What a call runs with.
#[derive(Debug, Clone)]
pub struct ToolContext {
    /// The folders it may use.
    pub roots: Arc<AllowedRoots>,
    /// Set when the call is cancelled or runs out of time.
    pub cancel: Arc<AtomicBool>,
    /// The longest the call may take.
    pub timeout: Duration,
    /// The Hub custom nodes may be downloaded from, when the server was started with `--hub`.
    pub hub: Option<Arc<Hub>>,
}

/// A tool as the client sees it.
#[derive(Debug, Clone)]
pub struct ToolSpec {
    /// Its name.
    pub name: &'static str,
    /// Its title.
    pub title: &'static str,
    /// What it does and when to use it.
    pub description: &'static str,
    /// Whether it only reads.
    pub read_only: bool,
    /// How many of the server's work slots it holds while it runs.
    pub slots: u32,
    /// The JSON Schema of its arguments.
    pub input_schema: Value,
}

const PIPELINE_DESCRIPTION: &str = "The pipeline: the text of a .hexlode file (JSON), or a \
    pipeline link (the full URL, or the part from `#`).";

const CUSTOM_NODES_DESCRIPTION: &str = "Absolute paths of the custom node modules (.wasm) the \
    pipeline needs, inside the allowed folders. Each is matched to the pipeline's \
    requires.customNodes by the SHA-256 of its bytes. A server started with --hub downloads the \
    ones not given.";

fn custom_nodes_schema() -> Value {
    json!({
        "type": "array",
        "description": CUSTOM_NODES_DESCRIPTION,
        "items": { "type": "string" },
        "maxItems": MAX_CUSTOM_NODES,
    })
}

/// Every tool, in the order the client lists them.
pub fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            name: "list_nodes",
            title: "List Hexlode nodes",
            description: "Lists every node type a Hexlode pipeline can use: its type, name, \
                category, whether it runs per item or combines items, what it does, whether this \
                build runs it natively, its default settings, and a JSON Schema of its settings \
                inferred from the defaults.",
            read_only: true,
            slots: 0,
            input_schema: json!({ "type": "object", "properties": {}, "additionalProperties": false }),
        },
        ToolSpec {
            name: "validate_pipeline",
            title: "Check a Hexlode pipeline",
            description: "Checks a pipeline without running it. Returns its name, node and \
                connection counts, the node types this build cannot run, the custom nodes whose \
                modules were not given, and connections that pass only some items. Custom node \
                modules that are given check their nodes' settings. A refused pipeline returns an \
                error with a stable code.",
            read_only: true,
            slots: 0,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "pipeline": { "type": "string", "description": PIPELINE_DESCRIPTION },
                    "customNodes": custom_nodes_schema(),
                },
                "required": ["pipeline"],
                "additionalProperties": false,
            }),
        },
        ToolSpec {
            name: "run_pipeline",
            title: "Run a Hexlode pipeline",
            description: "Runs a pipeline over image files and folders, and delivers what its \
                Output nodes produce into a folder. Every path must be absolute and inside a \
                folder the server allows. Existing files are kept unless overwrite is true. \
                Returns the delivered files, warnings, failures and refused inputs.",
            read_only: false,
            slots: WORK_SLOTS,
            input_schema: json!({
                "type": "object",
                "properties": {
                    "pipeline": { "type": "string", "description": PIPELINE_DESCRIPTION },
                    "inputs": {
                        "type": "array",
                        "description": "Absolute paths of image files and folders. Folders are read recursively, in name order; hidden files and links inside them are left out.",
                        "items": { "type": "string" },
                        "minItems": 1,
                        "maxItems": MAX_INPUT_PATHS,
                    },
                    "output": { "type": "string", "description": "The absolute path of the folder to deliver into. It is created when missing." },
                    "globs": {
                        "type": "array",
                        "description": "Take only files in folders whose path inside the folder matches one of these patterns, such as `*.png`. Case-insensitive.",
                        "items": { "type": "string" },
                        "maxItems": MAX_GLOBS,
                    },
                    "overwrite": { "type": "boolean", "default": false, "description": "Replace files that already exist in the output folder." },
                    "timeoutSeconds": { "type": "integer", "minimum": 1, "description": "Stop the run after this many seconds. The server's own limit applies too." },
                    "customNodes": custom_nodes_schema(),
                },
                "required": ["pipeline", "inputs", "output"],
                "additionalProperties": false,
            }),
        },
        ToolSpec {
            name: "inspect_image",
            title: "Inspect an image",
            description: "Reads an image inside an allowed folder and returns its format, stored \
                and displayed size, orientation, whether it has transparent pixels, and a \
                summary of its EXIF, XMP and ICC metadata.",
            read_only: true,
            slots: 1,
            input_schema: json!({
                "type": "object",
                "properties": { "path": { "type": "string", "description": "The absolute path of the image." } },
                "required": ["path"],
                "additionalProperties": false,
            }),
        },
    ]
}

/// The work slots the server has. A run takes all of them, an inspection one.
pub const WORK_SLOTS: u32 = 4;

/// The tool with this name.
pub fn find(name: &str) -> Option<ToolSpec> {
    specs().into_iter().find(|spec| spec.name == name)
}

fn invalid(message: String) -> Failure {
    Failure::new(Exit::Usage, "invalid_arguments", message)
}

fn arguments<T: DeserializeOwned>(arguments: &Map<String, Value>) -> Result<T, Failure> {
    serde_json::from_value(Value::Object(arguments.clone()))
        .map_err(|error| invalid(format!("The arguments are not valid: {error}.")))
}

/// Reads a pipeline given as file text or as a link.
pub fn read_pipeline_text(text: &str) -> Result<ValidPipeline, Failure> {
    if text.len() > MAX_PIPELINE_FILE_BYTES {
        return Err(Failure::new(
            Exit::Pipeline,
            "too_large",
            format!(
                "A pipeline is at most {} MB.",
                MAX_PIPELINE_FILE_BYTES / 1024 / 1024
            ),
        ));
    }
    let trimmed = text.trim();
    if trimmed.starts_with('{') {
        PipelineFile::import(trimmed).map_err(refused)
    } else if trimmed.contains('#') {
        decode_link(trimmed).map_err(refused)
    } else {
        Err(Failure::new(
            Exit::Pipeline,
            "not_pipeline_file",
            "Give the text of a .hexlode file, or a pipeline link with its `#`.",
        ))
    }
}

/// Infers a JSON Schema from a default value: its types, and the defaults themselves.
pub fn schema_of(value: &Value) -> Value {
    match value {
        Value::Null => json!({}),
        Value::Bool(_) => json!({ "type": "boolean" }),
        Value::Number(number) if number.is_f64() => json!({ "type": "number" }),
        Value::Number(_) => json!({ "type": "integer" }),
        Value::String(_) => json!({ "type": "string" }),
        Value::Array(items) => match items.first() {
            Some(first) => json!({ "type": "array", "items": schema_of(first) }),
            None => json!({ "type": "array" }),
        },
        Value::Object(fields) => {
            let properties: Map<String, Value> = fields
                .iter()
                .map(|(key, field)| {
                    let mut schema = schema_of(field);
                    if let Value::Object(schema) = &mut schema {
                        schema.insert("default".to_owned(), field.clone());
                    }
                    (key.clone(), schema)
                })
                .collect();
            json!({ "type": "object", "properties": properties })
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NodeEntry {
    #[serde(flatten)]
    row: NodeRow,
    default_settings: Value,
    settings_schema: Value,
}

fn list_nodes() -> Result<Value, Failure> {
    let nodes: Vec<NodeEntry> = rows(&Registry::builtin())
        .into_iter()
        .map(|row| {
            let defaults = NodeSettings::defaults(row.node_type)
                .map_or_else(|_| Value::Object(Map::new()), |settings| settings.to_json());
            NodeEntry {
                settings_schema: schema_of(&defaults),
                default_settings: defaults,
                row,
            }
        })
        .collect();
    to_value(&json!({ "nodes": nodes }))
}

fn to_value(value: &impl Serialize) -> Result<Value, Failure> {
    serde_json::to_value(value)
        .map_err(|error| Failure::new(Exit::Internal, "report_failed", error.to_string()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct ValidateArguments {
    pipeline: String,
    #[serde(default)]
    custom_nodes: Vec<String>,
}

/// The module files a call names: absolute paths inside the allowed folders.
fn module_paths(paths: &[String], roots: &AllowedRoots) -> Result<Vec<PathBuf>, Failure> {
    if paths.len() > MAX_CUSTOM_NODES {
        return Err(invalid(format!(
            "Give at most {MAX_CUSTOM_NODES} custom node modules."
        )));
    }
    paths.iter().map(|path| roots.existing(path)).collect()
}

fn validate_pipeline(
    arguments: &ValidateArguments,
    context: &ToolContext,
) -> Result<Value, Failure> {
    let modules = module_paths(&arguments.custom_nodes, &context.roots)?;
    let pipeline = read_pipeline_text(&arguments.pipeline)?;
    let Gathered { registry, .. } = gather(&pipeline, &modules, context.hub.as_deref())?;
    to_value(&check(&pipeline, &registry))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RunArguments {
    pipeline: String,
    inputs: Vec<String>,
    output: String,
    #[serde(default)]
    globs: Vec<String>,
    #[serde(default)]
    overwrite: bool,
    timeout_seconds: Option<u64>,
    #[serde(default)]
    custom_nodes: Vec<String>,
}

/// A delivered file.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveredFile {
    /// Where it is.
    pub path: PathBuf,
    /// Its size in bytes.
    pub size: u64,
    /// The Output node that delivered it.
    pub node_id: String,
}

/// A file the output folder refused.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefusedOutput {
    /// Its name in the output folder.
    pub name: String,
    /// Why.
    pub reason: String,
    /// The Output node that delivered it.
    pub node_id: String,
}

/// What `run_pipeline` returns.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    /// The pipeline's name.
    pub pipeline: String,
    /// How the run ended, as `hexlode run --json` reports it.
    pub exit: Exit,
    /// The exit code `hexlode run` would give.
    pub exit_code: u8,
    /// How the engine ended the run.
    pub status: hexlode_engine::RunStatus,
    /// The inputs it took.
    pub inputs: usize,
    /// The delivered files.
    pub delivered: Vec<DeliveredFile>,
    /// Warnings about items.
    pub warnings: Vec<ItemWarning>,
    /// Items that failed at a node.
    pub failures: Vec<ItemFailure>,
    /// Inputs that are not images Hexlode takes.
    pub refused_inputs: Vec<RefusedInput>,
    /// Files the output folder refused, such as names that already exist.
    pub refused_files: Vec<RefusedOutput>,
}

fn create_inside(folder: &Path, named: &str, roots: &AllowedRoots) -> Result<PathBuf, Failure> {
    fs::create_dir_all(folder).map_err(|error| {
        Failure::new(
            Exit::Output,
            "output_failed",
            format!("{named} could not be created: {error}."),
        )
    })?;
    let created = folder.canonicalize().map_err(|error| {
        Failure::new(
            Exit::Output,
            "output_failed",
            format!("{named} could not be opened: {error}."),
        )
    })?;
    if !roots.contains(&created) {
        return Err(Failure::new(
            Exit::Usage,
            "path_not_allowed",
            format!("{named} is outside the folders this server may use."),
        ));
    }
    Ok(created)
}

fn run_pipeline(arguments: &RunArguments, context: &ToolContext) -> Result<Value, Failure> {
    if arguments.inputs.is_empty() || arguments.inputs.len() > MAX_INPUT_PATHS {
        return Err(invalid(format!("Give 1 to {MAX_INPUT_PATHS} input paths.")));
    }
    if arguments.globs.len() > MAX_GLOBS
        || arguments
            .globs
            .iter()
            .any(|glob| glob.len() > MAX_GLOB_BYTES)
    {
        return Err(invalid(format!(
            "Give at most {MAX_GLOBS} patterns of at most {MAX_GLOB_BYTES} bytes."
        )));
    }
    let roots = &context.roots;
    let inputs = arguments
        .inputs
        .iter()
        .map(|path| roots.existing(path))
        .collect::<Result<Vec<PathBuf>, Failure>>()?;
    let output = roots.folder(&arguments.output)?;
    let modules = module_paths(&arguments.custom_nodes, roots)?;
    let pipeline = read_pipeline_text(&arguments.pipeline)?;
    let missing = missing_nodes(&pipeline, &Registry::builtin());
    if !missing.is_empty() {
        return Err(not_native(&missing));
    }
    let registry = prepare(
        &pipeline,
        &modules,
        context.hub.as_deref(),
        MISSING_MODULE_HINT,
    )?;
    let engine = Engine::new(registry);
    let rules = InputRules::new(&arguments.globs, Some(output.clone()), MAX_RUN_FILES)?;
    let files = collect(&inputs, &rules)?;
    let limits = ItemLimits::default();
    let (sources, refused_inputs) = check_sources(&files, &limits);
    // With no images the run refuses before it writes, so the folder is made only when there
    // are some. It is created here, then checked again, so a link put in its way meanwhile is
    // caught before anything is written.
    let created = if sources.is_empty() {
        output
    } else {
        create_inside(&output, &arguments.output, roots)?
    };
    let timeout = match arguments.timeout_seconds {
        Some(0) => return Err(invalid("timeoutSeconds must be at least 1.".to_owned())),
        Some(seconds) => Duration::from_secs(seconds).min(context.timeout),
        None => context.timeout,
    };
    let request = RunRequest {
        pipeline: &pipeline,
        sources: &sources,
        refused_inputs,
        output: &created,
        overwrite: arguments.overwrite,
        options: RunOptions {
            jobs: 0,
            memory_budget: Some(RUN_MEMORY_BUDGET),
            item_limits: limits,
            run_limits: RunLimits {
                timeout: Some(timeout),
                ..RunLimits::default()
            },
            cancel: Arc::clone(&context.cancel),
        },
    };
    // The output store resolves the folder once more; it must still be inside the allowed ones.
    let still_inside = |root: &Path| {
        if roots.contains(root) {
            Ok(())
        } else {
            Err(Failure::new(
                Exit::Usage,
                "path_not_allowed",
                format!(
                    "{} is outside the folders this server may use.",
                    arguments.output
                ),
            ))
        }
    };
    let summary = execute_checked(&engine, request, &ignore_events, &still_inside)?;
    let report = summary.report;
    let mut delivered = Vec::new();
    let mut refused_files = Vec::new();
    for delivery in report.deliveries {
        let folder = delivery.folder.unwrap_or_else(|| created.clone());
        delivered.extend(delivery.files.into_iter().map(|file| DeliveredFile {
            path: folder.join(&file.name),
            size: file.size,
            node_id: delivery.node_id.clone(),
        }));
        refused_files.extend(delivery.refused.into_iter().map(|file| RefusedOutput {
            name: file.name,
            reason: file.reason,
            node_id: delivery.node_id.clone(),
        }));
    }
    to_value(&RunResult {
        pipeline: summary.pipeline,
        exit: summary.exit,
        exit_code: summary.exit_code,
        status: report.status,
        inputs: summary.inputs,
        delivered,
        warnings: report.warnings,
        failures: report.failures,
        refused_inputs: summary.refused_inputs,
        refused_files,
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InspectArguments {
    path: String,
}

fn inspect_image(arguments: &InspectArguments, context: &ToolContext) -> Result<Value, Failure> {
    let path = context.roots.existing(&arguments.path)?;
    to_value(&inspect_path(&path, &ItemLimits::default())?)
}

/// Calls a tool. Its result, or its failure, is what the client receives.
pub fn call(name: &str, raw: &Map<String, Value>, context: &ToolContext) -> Result<Value, Failure> {
    match name {
        "list_nodes" => {
            if !raw.is_empty() {
                return Err(invalid("list_nodes takes no arguments.".to_owned()));
            }
            list_nodes()
        }
        "validate_pipeline" => validate_pipeline(&arguments(raw)?, context),
        "run_pipeline" => run_pipeline(&arguments(raw)?, context),
        "inspect_image" => inspect_image(&arguments(raw)?, context),
        other => Err(invalid(format!("There is no tool named {other}."))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tool_has_an_object_schema_and_a_unique_name() {
        let specs = specs();
        let mut names: Vec<&str> = specs.iter().map(|spec| spec.name).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), 4);
        for spec in &specs {
            assert_eq!(spec.input_schema["type"], "object");
            assert!(spec.slots <= WORK_SLOTS);
        }
        assert!(find("run_pipeline").is_some_and(|spec| !spec.read_only));
        assert!(find("nope").is_none());
    }

    #[test]
    fn schemas_follow_the_defaults() {
        let schema =
            schema_of(&json!({ "width": 800, "fit": "contain", "quality": 0.8, "keep": [1] }));
        assert_eq!(schema["type"], "object");
        assert_eq!(
            schema["properties"]["width"],
            json!({ "type": "integer", "default": 800 })
        );
        assert_eq!(schema["properties"]["fit"]["type"], "string");
        assert_eq!(schema["properties"]["quality"]["type"], "number");
        assert_eq!(schema["properties"]["keep"]["items"]["type"], "integer");
    }

    #[test]
    fn pipelines_are_read_from_text_or_links_and_nothing_else() {
        let failure = read_pipeline_text("/etc/passwd").unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Pipeline, "not_pipeline_file")
        );
        let failure = read_pipeline_text("{ not json").unwrap_err();
        assert_eq!(failure.code, "not_pipeline_file");
        let failure = read_pipeline_text(&" ".repeat(MAX_PIPELINE_FILE_BYTES + 1)).unwrap_err();
        assert_eq!(failure.code, "too_large");
    }

    #[test]
    fn list_nodes_gives_defaults_and_unknown_arguments_are_refused() {
        let context = ToolContext {
            roots: Arc::new(AllowedRoots::default()),
            cancel: Arc::new(AtomicBool::new(false)),
            timeout: Duration::from_secs(5),
            hub: None,
        };
        let value = call("list_nodes", &Map::new(), &context).unwrap();
        let resize = value["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["type"] == "resize")
            .unwrap();
        assert_eq!(resize["native"], true);
        assert!(resize["defaultSettings"].is_object());
        assert_eq!(resize["settingsSchema"]["type"], "object");
        let mut extra = Map::new();
        extra.insert("pipeline".to_owned(), json!("{}"));
        extra.insert("unexpected".to_owned(), json!(1));
        let failure = call("validate_pipeline", &extra, &context).unwrap_err();
        assert_eq!(failure.code, "invalid_arguments");
        let failure = call(
            "inspect_image",
            &Map::from_iter([("path".to_owned(), json!("/tmp/a.png"))]),
            &context,
        )
        .unwrap_err();
        assert_eq!(failure.code, "no_allowed_folders");
    }
}
