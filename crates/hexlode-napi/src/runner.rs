//! Runs a pipeline over files held in memory and hands back what the Output nodes delivered.

use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use hexlode_codecs::sniff;
use hexlode_engine::error::codes as item_codes;
use hexlode_engine::events::ignore_events;
use hexlode_engine::names::NameResolver;
use hexlode_engine::{
    Engine, ItemFailure, ItemLimits, ItemWarning, MemoryOutput, Registry, RunLimits, RunOptions,
    RunStatus, SourceItem,
};
use hexlode_format::{CATALOGUE, FileError, PipelineFile};

use crate::boundary::{
    BoundaryError, CheckedOptions, InputFile, MAX_FILE_BYTES, MAX_FILES, MAX_OUTPUT_BYTES,
    check_files, check_pipeline_size, codes,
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

/// The node types the native engine runs, in catalogue order.
pub fn native_node_types() -> Vec<String> {
    let registry = Registry::builtin();
    CATALOGUE
        .iter()
        .filter(|info| registry.implements(info.node_type))
        .map(|info| info.node_type.to_owned())
        .collect()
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

/// Checks the pipeline and the files, runs the pipeline over them and collects what it delivered.
///
/// Refuses a pipeline with node types the native engine does not run, and any file that is not an
/// image the engine reads or that has more pixels than the options allow. Items that fail at a
/// node do not stop the run; they come back in [`RunOutcome::failures`].
pub fn run(
    pipeline_json: &str,
    files: Vec<InputFile>,
    options: &CheckedOptions,
) -> Result<RunOutcome, BoundaryError> {
    check_pipeline_size(pipeline_json.len())?;
    check_files(
        files
            .iter()
            .map(|file| (file.name.as_str(), file.bytes.len())),
    )?;
    let pipeline = PipelineFile::import(pipeline_json).map_err(|error| invalid_pipeline(&error))?;
    let engine = Engine::builtin();
    let missing = engine.registry().missing(&pipeline);
    if !missing.is_empty() {
        return Err(BoundaryError::new(
            codes::UNSUPPORTED_NODES,
            missing.join(", "),
        ));
    }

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
        .map_err(|error| BoundaryError::new(codes::INTERNAL, error.to_string()))?;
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
        json!({ "id": id, "type": node_type, "settings": settings, "position": { "x": 0, "y": 0 } })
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
        let outcome = run(&text, vec![file("photo.png", PHOTO_PNG)], &options()).unwrap();
        let mut paths: Vec<&str> = outcome
            .outputs
            .iter()
            .map(|output| output.path.as_str())
            .collect();
        paths.sort_unstable();
        assert_eq!(paths, ["first/photo.png", "second/photo.png"]);
        assert!(outcome.outputs.iter().all(|output| output.format == "png"));
    }

    #[test]
    fn pipelines_with_nodes_the_engine_lacks_are_refused_before_any_file_is_read() {
        let text = pipeline(
            &json!([
                node("files", "files", json!({})),
                node("palette", "palette", json!({})),
                node("output", "output", json!({})),
            ]),
            &json!([link("a", "files", "output")]),
        );
        let error = run(&text, vec![file("not-an-image.png", b"hello")], &options()).unwrap_err();
        assert_eq!(error.code, codes::UNSUPPORTED_NODES);
        assert_eq!(error.message, "palette");
    }

    #[test]
    fn damaged_pipelines_are_refused_with_the_format_code() {
        let error = run(
            "{\"format\":\"hexlode-pipeline\"",
            vec![file("a.png", PHOTO_PNG)],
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
        assert!(!types.iter().any(|known| known == "palette"));
    }

    #[test]
    fn formats_fall_back_to_the_extension() {
        assert_eq!(format_of("a/b.PDF", b"%PDF-1.7"), "pdf");
        assert_eq!(format_of("a.b/c", b"?"), "unknown");
        assert_eq!(format_of("x.png", PHOTO_JPG), "jpeg");
    }
}
