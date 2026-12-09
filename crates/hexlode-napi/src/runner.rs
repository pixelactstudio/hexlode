//! Runs a pipeline over files held in memory and hands back what the Output nodes delivered.

use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use hexlode_codecs::sniff;
use hexlode_engine::custom::{CustomNodeRefusal, CustomNodes, shared_host, used_custom_nodes};
use hexlode_engine::error::codes as item_codes;
use hexlode_engine::events::ignore_events;
use hexlode_engine::names::NameResolver;
use hexlode_engine::{
    Engine, ItemFailure, ItemLimits, ItemWarning, MemoryOutput, Registry, RunError, RunLimits,
    RunOptions, RunStatus, SourceItem,
};
use hexlode_format::catalogue::{CUSTOM_NODE, custom_sha256};
use hexlode_format::{CATALOGUE, FileError, PipelineFile, ValidPipeline};

use crate::boundary::{
    BoundaryError, CheckedOptions, InputFile, MAX_FILE_BYTES, MAX_FILES, MAX_OUTPUT_BYTES,
    ModuleFile, check_files, check_modules, check_pipeline_size, codes,
};

/// A file an Output node delivered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutputFile {
    /// Its path in the run's results. With several Output nodes, each node's files sit in a folder
    /// named after the node.
    pub path: String,
    /// Its bytes.
    pub bytes: Vec<u8>,
    /// Its format, such as `webp`, read from its bytes.
    pub format: String,
}

/// A warning or a failure of one item at one node.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Issue {
    /// The node.
    pub node_id: String,
    /// The index of the file it came from, absent after combining nodes.
    pub source: Option<u32>,
    /// That file's name.
    pub name: Option<String>,
    /// A stable code.
    pub code: String,
    /// What happened, in words for people.
    pub message: String,
}

/// What a run produced.
#[derive(Debug, Clone, PartialEq)]
pub struct RunOutcome {
    /// `complete`, `timed-out`, `cancelled` or `failed`.
    pub status: &'static str,
    /// How long the run took, in milliseconds.
    pub elapsed_ms: f64,
    /// Every delivered file, in delivery order.
    pub outputs: Vec<OutputFile>,
    /// Every warning.
    pub warnings: Vec<Issue>,
    /// Every item that failed at a node.
    pub failures: Vec<Issue>,
}

/// The node types the native engine runs, in catalogue order, then `custom`: custom nodes run
/// when the caller gives their modules.
pub fn native_node_types() -> Vec<String> {
    let registry = Registry::builtin();
    CATALOGUE
        .iter()
        .filter(|info| registry.implements(info.node_type))
        .map(|info| info.node_type.to_owned())
        .chain(std::iter::once(CUSTOM_NODE.node_type.to_owned()))
        .collect()
}

/// The built-in nodes and the custom nodes the pipeline uses, loaded from the modules given.
/// Modules the pipeline does not use are not compiled.
fn registry_for(
    pipeline: &ValidPipeline,
    modules: Vec<ModuleFile>,
) -> Result<Registry, BoundaryError> {
    let used = used_custom_nodes(pipeline);
    if used.is_empty() {
        return Ok(Registry::builtin());
    }
    let host =
        shared_host().map_err(|error| BoundaryError::new(codes::INTERNAL, error.to_string()))?;
    let mut custom = CustomNodes::new(host);
    for module in modules {
        let Some(node) = used.iter().find(|node| node.sha256 == module.sha256) else {
            continue;
        };
        custom
            .load(&module.sha256, &module.bytes)
            .map_err(|error| {
                BoundaryError::new(
                    codes::INVALID_CUSTOM_NODE,
                    format!(
                        "{}: The custom node {} ({}) cannot run: {error}.",
                        error.code(),
                        node.id,
                        node.sha256
                    ),
                )
            })?;
    }
    custom.check(pipeline).map_err(|refusal| match refusal {
        CustomNodeRefusal::Missing(_) => {
            BoundaryError::new(codes::CUSTOM_NODE_MISSING, refusal.to_string())
        }
        CustomNodeRefusal::Settings { .. } => BoundaryError::new(
            codes::INVALID_PIPELINE,
            format!("{refusal} ({})", refusal.code()),
        ),
    })?;
    Ok(custom.registry())
}

fn invalid_pipeline(error: &FileError) -> BoundaryError {
    let message = match &error.detail {
        Some(detail) => format!("{} ({}: {detail})", error.message, error.code),
        None => format!("{} ({})", error.message, error.code),
    };
    BoundaryError::new(codes::INVALID_PIPELINE, message)
}

fn status_name(status: RunStatus) -> &'static str {
    match status {
        RunStatus::Complete => "complete",
        RunStatus::Cancelled => "cancelled",
        RunStatus::TimedOut => "timed-out",
        RunStatus::Failed => "failed",
    }
}

/// The format of a delivered file: from its bytes, or its extension when its bytes are not an
/// image format the codecs know.
fn format_of(name: &str, bytes: &[u8]) -> String {
    if let Some(format) = sniff(bytes) {
        return format.id().to_owned();
    }
    let leaf = name.rsplit('/').next().unwrap_or(name);
    leaf.rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .filter(|extension| !extension.is_empty())
        .unwrap_or_else(|| "unknown".to_owned())
}

fn issue_from_failure(failure: ItemFailure) -> Issue {
    Issue {
        node_id: failure.node_id,
        source: failure.source.and_then(|index| u32::try_from(index).ok()),
        name: failure.name,
        code: failure.code,
        message: failure.message,
    }
}

fn issue_from_warning(warning: ItemWarning) -> Issue {
    Issue {
        node_id: warning.node_id,
        source: warning.source.and_then(|index| u32::try_from(index).ok()),
        name: warning.name,
        code: warning.code,
        message: warning.message,
    }
}

/// Checks the pipeline, the files and the custom node modules, runs the pipeline over the files
/// and collects what it delivered.
///
/// Refuses a pipeline with node types the native engine does not run, a custom node whose module
/// is not among `modules` (`custom_node_missing`) or is refused (`invalid_custom_node`), custom
/// node settings the module's manifest refuses (`invalid_pipeline`), and any file that is not an
/// image the engine reads or that has more pixels than the options allow. Items that fail at a
/// node do not stop the run; they come back in [`RunOutcome::failures`].
pub fn run(
    pipeline_json: &str,
    files: Vec<InputFile>,
    modules: Vec<ModuleFile>,
    options: &CheckedOptions,
) -> Result<RunOutcome, BoundaryError> {
    check_pipeline_size(pipeline_json.len())?;
    check_files(
        files
            .iter()
            .map(|file| (file.name.as_str(), file.bytes.len())),
    )?;
    check_modules(
        modules
            .iter()
            .map(|module| (module.sha256.as_str(), module.bytes.len())),
    )?;
    let pipeline = PipelineFile::import(pipeline_json).map_err(|error| invalid_pipeline(&error))?;
    let missing: Vec<String> = Registry::builtin()
        .missing(&pipeline)
        .into_iter()
        .filter(|node_type| custom_sha256(node_type).is_none())
        .collect();
    if !missing.is_empty() {
        return Err(BoundaryError::new(
            codes::UNSUPPORTED_NODES,
            missing.join(", "),
        ));
    }
    let engine = Engine::new(registry_for(&pipeline, modules)?);

    let item_limits = ItemLimits {
        max_input_bytes: MAX_FILE_BYTES,
        max_decode_bytes: options.max_pixels.saturating_mul(4),
        ..ItemLimits::default()
    };
    let mut sources = Vec::with_capacity(files.len());
    for (index, file) in files.into_iter().enumerate() {
        let source =
            SourceItem::from_bytes(file.bytes, &file.name, &item_limits).map_err(|error| {
                let code = if error.code == item_codes::INVALID_DIMENSIONS {
                    codes::IMAGE_TOO_LARGE
                } else {
                    codes::INVALID_FILE
                };
                BoundaryError::new(code, format!("File {index}: {}", error.message))
            })?;
        sources.push(source);
    }

    let run_options = RunOptions {
        jobs: options.jobs,
        memory_budget: Some(options.memory_bytes),
        item_limits,
        // The engine stops the run with the status `timed-out` once the time limit passes.
        run_limits: RunLimits {
            max_sources: MAX_FILES,
            timeout: Some(options.timeout),
        },
        cancel: Arc::new(AtomicBool::new(false)),
    };
    let store = MemoryOutput::new();
    let report = engine
        .run(&pipeline, &sources, &store, &run_options, &ignore_events)
        .map_err(|error| match error {
            RunError::MissingCustomNodes(_) => {
                BoundaryError::new(codes::CUSTOM_NODE_MISSING, error.to_string())
            }
            other => BoundaryError::new(codes::INTERNAL, other.to_string()),
        })?;
    drop(sources);

    let several = report.deliveries.len() > 1;
    let mut outputs = Vec::new();
    let mut total: u64 = 0;
    for delivery in &report.deliveries {
        let folder = several.then(|| {
            NameResolver::new()
                .resolve(&delivery.node_id)
                .replace('/', "-")
        });
        for (name, bytes) in store.files(&delivery.node_id) {
            total = total.saturating_add(bytes.len() as u64);
            if total > MAX_OUTPUT_BYTES {
                return Err(BoundaryError::new(
                    codes::OUTPUT_TOO_LARGE,
                    format!("The delivered files add up to more than {MAX_OUTPUT_BYTES} bytes."),
                ));
            }
            let format = format_of(&name, &bytes);
            let path = match &folder {
                Some(folder) => format!("{folder}/{name}"),
                None => name,
            };
            outputs.push(OutputFile {
                path,
                bytes,
                format,
            });
        }
    }

    Ok(RunOutcome {
        status: status_name(report.status),
        elapsed_ms: report.ms,
        outputs,
        warnings: report
            .warnings
            .into_iter()
            .map(issue_from_warning)
            .collect(),
        failures: report
            .failures
            .into_iter()
            .map(issue_from_failure)
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use hexlode_engine::inspect::inspect_file;
    use serde_json::{Value, json};

    use super::*;

    const PHOTO_JPG: &[u8] = include_bytes!("../../../packages/conformance/fixtures/photo.jpg");
    const PHOTO_PNG: &[u8] = include_bytes!("../../../packages/conformance/fixtures/photo.png");

    fn options() -> CheckedOptions {
        CheckedOptions {
            jobs: 2,
            memory_bytes: 256 * 1024 * 1024,
            timeout: Duration::from_secs(60),
            max_pixels: 1_000_000,
        }
    }

    fn node(id: &str, node_type: &str, settings: Value) -> Value {
        let mut node = json!({ "id": id, "type": node_type, "position": { "x": 0, "y": 0 } });
        node["settings"] = settings;
        node
    }

    fn link(id: &str, source: &str, target: &str) -> Value {
        json!({ "id": id, "source": source, "sourcePort": "out", "target": target })
    }

    fn pipeline(nodes: &Value, connections: &Value) -> String {
        json!({
            "format": "hexlode-pipeline",
            "version": 2,
            "name": "Test",
            "pipeline": { "nodes": nodes, "connections": connections },
        })
        .to_string()
    }

    fn resize_then_convert() -> String {
        pipeline(
            &json!([
                node("files", "files", json!({})),
                node("resize", "resize", json!({ "mode": "width", "width": 24 })),
                node("convert", "convert", json!({ "format": "webp" })),
                node("output", "output", json!({})),
            ]),
            &json!([
                link("a", "files", "resize"),
                link("b", "resize", "convert"),
                link("c", "convert", "output"),
            ]),
        )
    }

    fn file(name: &str, bytes: &[u8]) -> InputFile {
        InputFile {
            name: name.to_owned(),
            bytes: bytes.to_vec(),
        }
    }

    #[test]
    fn resize_then_convert_delivers_decodable_files_of_the_new_size_and_format() {
        let outcome = run(
            &resize_then_convert(),
            vec![
                file("photo.jpg", PHOTO_JPG),
                file("trip/photo.png", PHOTO_PNG),
            ],
            Vec::new(),
            &options(),
        )
        .unwrap();
        assert_eq!(outcome.status, "complete");
        assert!(outcome.failures.is_empty(), "{:?}", outcome.failures);
        let paths: Vec<&str> = outcome
            .outputs
            .iter()
            .map(|output| output.path.as_str())
            .collect();
        assert_eq!(paths, ["photo.webp", "trip/photo.webp"]);
        for output in &outcome.outputs {
            assert_eq!(output.format, "webp");
            let decoded = inspect_file(&output.bytes, &ItemLimits::default()).unwrap();
            assert_eq!(
                (decoded.format.as_str(), decoded.width, decoded.height),
                ("webp", 24, 16)
            );
        }
    }

    #[test]
    fn several_output_nodes_deliver_into_a_folder_each() {
        let text = pipeline(
            &json!([
                node("files", "files", json!({})),
                node("first", "output", json!({})),
                node("second", "output", json!({})),
            ]),
            &json!([link("a", "files", "first"), link("b", "files", "second")]),
        );
        let outcome = run(
            &text,
            vec![file("photo.png", PHOTO_PNG)],
            Vec::new(),
            &options(),
        )
        .unwrap();
        let mut paths: Vec<&str> = outcome
            .outputs
            .iter()
            .map(|output| output.path.as_str())
            .collect();
        paths.sort_unstable();
        assert_eq!(paths, ["first/photo.png", "second/photo.png"]);
        assert!(outcome.outputs.iter().all(|output| output.format == "png"));
    }

    const INVERT: &str = include_str!("../../hexlode-engine/tests/fixtures/invert.wat");
    const HUB_ID: &str = "@test/invert@1.0.0";

    /// The invert node: every colour becomes its opposite and alpha is kept.
    fn invert() -> Vec<u8> {
        wat::parse_str(INVERT).unwrap()
    }

    fn module(bytes: Vec<u8>) -> ModuleFile {
        ModuleFile {
            sha256: hexlode_engine::custom::sha256_hex(&bytes),
            bytes,
        }
    }

    /// Files, then the custom node with this SHA-256 and settings, then Output.
    fn custom_pipeline(sha256: &str, settings: Value) -> String {
        json!({
            "format": "hexlode-pipeline",
            "version": 2,
            "name": "Custom",
            "pipeline": {
                "nodes": [
                    node("files", "files", json!({})),
                    node("invert", &format!("custom:{sha256}"), settings),
                    node("output", "output", json!({})),
                ],
                "connections": [link("a", "files", "invert"), link("b", "invert", "output")],
            },
            "requires": { "customNodes": [{ "id": HUB_ID, "sha256": sha256 }] },
        })
        .to_string()
    }

    #[test]
    fn pipelines_with_custom_nodes_whose_module_is_missing_are_refused_before_any_file_is_read() {
        let invert = module(invert());
        let text = custom_pipeline(&invert.sha256, json!({}));
        // Another module does not stand in for the one the pipeline needs.
        let other = module(b"\0asm\x01\0\0\0".to_vec());
        let error = run(
            &text,
            vec![file("not-an-image.png", b"hello")],
            vec![other],
            &options(),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::CUSTOM_NODE_MISSING);
        assert!(
            error
                .message
                .contains(&format!("{HUB_ID} ({})", invert.sha256)),
            "{}",
            error.message
        );
    }

    #[test]
    fn custom_nodes_run_from_the_modules_given() {
        let invert = module(invert());
        let text = custom_pipeline(&invert.sha256, json!({ "mix": 100 }));
        let outcome = run(
            &text,
            vec![file("photo.png", PHOTO_PNG)],
            vec![invert],
            &options(),
        )
        .unwrap();
        assert_eq!(outcome.status, "complete");
        assert!(outcome.failures.is_empty(), "{:?}", outcome.failures);
        assert_eq!(outcome.outputs.len(), 1);
        assert_eq!(outcome.outputs[0].format, "png");
        // Red on the left half and blue on the right become cyan and yellow.
        let decoded = inspect_file(&outcome.outputs[0].bytes, &ItemLimits::default()).unwrap();
        assert_eq!((decoded.width, decoded.height), (48, 32));
        let left = decoded.pixels.pixel(4, 16).unwrap();
        let right = decoded.pixels.pixel(44, 16).unwrap();
        assert!(
            left[0] <= 2 && left[1] >= 253 && left[2] >= 253 && left[3] == 255,
            "{left:?}"
        );
        assert!(
            right[0] >= 253 && right[1] >= 253 && right[2] <= 2,
            "{right:?}"
        );
    }

    #[test]
    fn custom_node_modules_and_settings_are_checked_before_the_run() {
        let invert = module(invert());
        let sha256 = invert.sha256.clone();

        // Bytes that do not hash to the SHA-256 they were given under.
        let wrong = ModuleFile {
            sha256: sha256.clone(),
            bytes: b"\0asm\x01\0\0\0".to_vec(),
        };
        let error = run(
            &custom_pipeline(&sha256, json!({})),
            vec![file("a.png", PHOTO_PNG)],
            vec![wrong],
            &options(),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::INVALID_CUSTOM_NODE);
        assert!(
            error.message.starts_with("hash_mismatch: "),
            "{}",
            error.message
        );

        // Bytes that are not WebAssembly.
        let broken = module(b"not WebAssembly".to_vec());
        let error = run(
            &custom_pipeline(&broken.sha256, json!({})),
            vec![file("a.png", PHOTO_PNG)],
            vec![broken],
            &options(),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::INVALID_CUSTOM_NODE);
        assert!(
            error.message.starts_with("invalid_module: "),
            "{}",
            error.message
        );

        // Settings the manifest refuses: `mix` runs from 0 to 100.
        let error = run(
            &custom_pipeline(&sha256, json!({ "mix": 101 })),
            vec![file("a.png", PHOTO_PNG)],
            vec![invert],
            &options(),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::INVALID_PIPELINE);
        assert!(
            error.message.ends_with("(bad_settings)"),
            "{}",
            error.message
        );
    }

    #[test]
    fn a_module_that_traps_fails_its_items() {
        let text = INVERT.replace(
            r#"(export "hexlode_process" (func $invert))"#,
            r#"(export "hexlode_process" (func $trap))"#,
        );
        let trapping = module(wat::parse_str(text).unwrap());
        let outcome = run(
            &custom_pipeline(&trapping.sha256, json!({})),
            vec![file("photo.png", PHOTO_PNG)],
            vec![trapping],
            &options(),
        )
        .unwrap();
        assert_eq!(outcome.outputs, [] as [OutputFile; 0]);
        assert_eq!(outcome.failures.len(), 1);
        assert_eq!(outcome.failures[0].node_id, "invert");
        assert_eq!(outcome.failures[0].code, "trap");
    }

    #[test]
    fn damaged_pipelines_are_refused_with_the_format_code() {
        let error = run(
            "{\"format\":\"hexlode-pipeline\"",
            vec![file("a.png", PHOTO_PNG)],
            Vec::new(),
            &options(),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::INVALID_PIPELINE);
        assert!(
            error.message.contains("not_pipeline_file"),
            "{}",
            error.message
        );
    }

    #[test]
    fn files_that_are_not_images_are_refused_by_index() {
        let error = run(
            &resize_then_convert(),
            vec![file("a.png", PHOTO_PNG), file("b.png", b"hello")],
            Vec::new(),
            &options(),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::INVALID_FILE);
        assert!(error.message.starts_with("File 1: "), "{}", error.message);
    }

    #[test]
    fn images_over_the_pixel_limit_are_refused() {
        // The fixture is 48 by 32: 1536 pixels.
        let small = CheckedOptions {
            max_pixels: 1_535,
            ..options()
        };
        let error = run(
            &resize_then_convert(),
            vec![file("a.png", PHOTO_PNG)],
            Vec::new(),
            &small,
        )
        .unwrap_err();
        assert_eq!(error.code, codes::IMAGE_TOO_LARGE);
        let exact = CheckedOptions {
            max_pixels: 1_536,
            ..options()
        };
        assert!(
            run(
                &resize_then_convert(),
                vec![file("a.png", PHOTO_PNG)],
                Vec::new(),
                &exact
            )
            .is_ok()
        );
    }

    #[test]
    fn unsafe_names_are_refused_even_when_called_directly() {
        let error = run(
            &resize_then_convert(),
            vec![file("../a.png", PHOTO_PNG)],
            Vec::new(),
            &options(),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::INVALID_FILE_NAME);
    }

    #[test]
    fn the_native_list_names_what_the_engine_runs() {
        let types = native_node_types();
        for node_type in ["files", "resize", "convert", "output"] {
            assert!(types.iter().any(|known| known == node_type), "{node_type}");
        }
        // Custom nodes are listed once, as `custom`: they run when their module is given.
        assert_eq!(types.last().map(String::as_str), Some("custom"));
        assert_eq!(
            types
                .iter()
                .filter(|known| known.starts_with("custom"))
                .count(),
            1
        );
        // Every other type listed is one the built-in registry implements.
        let registry = Registry::builtin();
        for node_type in &types[..types.len() - 1] {
            assert!(registry.implements(node_type), "{node_type}");
        }
    }

    #[test]
    fn formats_fall_back_to_the_extension() {
        assert_eq!(format_of("a/b.PDF", b"%PDF-1.7"), "pdf");
        assert_eq!(format_of("a.b/c", b"?"), "unknown");
        assert_eq!(format_of("x.png", PHOTO_JPG), "jpeg");
    }
}
