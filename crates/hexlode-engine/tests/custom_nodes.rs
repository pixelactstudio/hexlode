//! Runs pipelines with custom nodes: WebAssembly modules written in text in `fixtures/invert.wat`,
//! compiled when the tests run, and checked by decoding what the run delivered.

use std::path::PathBuf;
use std::sync::Arc;

use hexlode_engine::custom::{CustomNodeRefusal, CustomNodes, Host, ModuleLimits, sha256_hex};
use hexlode_engine::inspect::inspect_file;
use hexlode_engine::{
    Engine, ItemLimits, MemoryOutput, RunError, RunEvent, RunOptions, RunReport, RunStatus,
    SourceItem,
};
use hexlode_format::{CustomNodeRef, ItemFormat, PipelineFile, ValidPipeline};
use serde_json::{Value, json};

const INVERT: &str = include_str!("fixtures/invert.wat");
const PROCESS_EXPORT: &str = r#"(export "hexlode_process" (func $invert))"#;

/// The invert node.
fn invert() -> Vec<u8> {
    wat::parse_str(INVERT).expect("the invert module is valid WebAssembly text")
}

/// The test module with another function behind `hexlode_process`: `$trap` or `$spin`.
fn processing_with(function: &str) -> Vec<u8> {
    let text = INVERT.replace(
        PROCESS_EXPORT,
        &format!(r#"(export "hexlode_process" (func ${function}))"#),
    );
    assert_ne!(text, INVERT);
    wat::parse_str(text).expect("the test module is valid WebAssembly text")
}

/// A host whose calls stop after a few million operations, so a module that loops ends quickly.
/// The invert node needs about twenty operations a byte, far less than this for the fixtures.
fn host() -> Arc<Host> {
    let limits = ModuleLimits {
        process_fuel: 20_000_000,
        ..ModuleLimits::default()
    };
    Arc::new(Host::new(limits).unwrap())
}

fn custom_nodes(modules: &[&[u8]]) -> CustomNodes {
    let mut custom = CustomNodes::new(host());
    for bytes in modules {
        custom.load(&sha256_hex(bytes), bytes).unwrap();
    }
    custom
}

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/conformance/fixtures")
        .join(name)
}

fn sources(names: &[&str]) -> Vec<SourceItem> {
    names
        .iter()
        .map(|name| SourceItem::from_path(&fixture(name), name, &ItemLimits::default()).unwrap())
        .collect()
}

fn node(id: &str, node_type: &str, settings: Value) -> Value {
    let mut node = json!({ "id": id, "type": node_type, "position": { "x": 0, "y": 0 } });
    node["settings"] = settings;
    node
}

fn link(id: &str, source: &str, target: &str) -> Value {
    json!({ "id": id, "source": source, "sourcePort": "out", "target": target })
}

/// Files, then the custom node `custom` with these settings, then Output, requiring the module
/// with this SHA-256 under the Hub id `@test/invert@1.0.0`.
fn pipeline(sha256: &str, settings: Value) -> ValidPipeline {
    let text = json!({
        "format": "hexlode-pipeline",
        "version": 2,
        "name": "Custom",
        "pipeline": {
            "nodes": [
                node("files", "files", json!({})),
                node("custom", &format!("custom:{sha256}"), settings),
                node("output", "output", json!({})),
            ],
            "connections": [link("a", "files", "custom"), link("b", "custom", "output")],
        },
        "requires": { "customNodes": [{ "id": "@test/invert@1.0.0", "sha256": sha256 }] },
    })
    .to_string();
    PipelineFile::import(&text).unwrap()
}

fn run(
    custom: &CustomNodes,
    pipeline: &ValidPipeline,
    inputs: &[&str],
) -> (RunReport, MemoryOutput) {
    let output = MemoryOutput::new();
    let options = RunOptions {
        jobs: 2,
        ..RunOptions::default()
    };
    let report = Engine::new(custom.registry())
        .run(
            pipeline,
            &sources(inputs),
            &output,
            &options,
            &|_: &RunEvent| {},
        )
        .unwrap();
    (report, output)
}

fn close(actual: [u8; 4], expected: [u8; 4], tolerance: u8) -> bool {
    actual
        .iter()
        .zip(expected)
        .all(|(a, e)| a.abs_diff(e) <= tolerance)
}

#[test]
fn a_custom_node_replaces_the_pixels_and_runs_on_every_item() {
    let module = invert();
    let sha256 = sha256_hex(&module);
    let custom = custom_nodes(&[&module]);
    let (report, output) = run(
        &custom,
        &pipeline(&sha256, json!({ "mix": 50 })),
        &["photo.png", "alpha.png"],
    );

    assert_eq!(report.status, RunStatus::Complete);
    assert!(report.failures.is_empty(), "{:?}", report.failures);
    let counts = report
        .nodes
        .iter()
        .find(|counts| counts.node_id == "custom")
        .unwrap();
    assert_eq!(counts.processed, 2);
    let files = output.files("output");
    let names: Vec<&str> = files.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, ["photo.png", "alpha.png"]);

    // Red on the left half and blue on the right become cyan and yellow.
    let photo = inspect_file(&files[0].1, &ItemLimits::default()).unwrap();
    assert_eq!(
        (photo.format, photo.width, photo.height),
        (ItemFormat::Png, 48, 32)
    );
    assert!(close(
        photo.pixels.pixel(4, 16).unwrap(),
        [0, 255, 255, 255],
        2
    ));
    assert!(close(
        photo.pixels.pixel(44, 16).unwrap(),
        [255, 255, 0, 255],
        2
    ));
    // Alpha is kept: the top half of `alpha.png` stays transparent.
    let alpha = inspect_file(&files[1].1, &ItemLimits::default()).unwrap();
    assert_eq!(alpha.pixels.pixel(4, 4).unwrap()[3], 0);
    assert!(close(
        alpha.pixels.pixel(4, 28).unwrap(),
        [0, 255, 255, 255],
        2
    ));
    // The pixels changed, so the file was encoded again.
    assert_ne!(files[0].1, std::fs::read(fixture("photo.png")).unwrap());
}

#[test]
fn the_image_is_turned_upright_before_the_module_sees_it() {
    let module = invert();
    let sha256 = sha256_hex(&module);
    let custom = custom_nodes(&[&module]);
    // `oriented.jpg` stores 48 by 32 pixels, red left and blue right, tagged with orientation 6:
    // upright it is 32 by 48, red on top and blue below.
    let (report, output) = run(&custom, &pipeline(&sha256, json!({})), &["oriented.jpg"]);
    assert!(report.failures.is_empty(), "{:?}", report.failures);
    let files = output.files("output");
    let file = inspect_file(&files[0].1, &ItemLimits::default()).unwrap();
    assert_eq!(
        (file.format, file.width, file.height),
        (ItemFormat::Jpeg, 32, 48)
    );
    assert_eq!(file.exif_orientation(), 1);
    assert_eq!(file.orientation, 1);
    let top = file.pixels.pixel(16, 4).unwrap();
    let bottom = file.pixels.pixel(16, 44).unwrap();
    assert!(close(top, [0, 255, 255, 255], 48), "{top:?}");
    assert!(close(bottom, [255, 255, 0, 255], 48), "{bottom:?}");
}

#[test]
fn a_module_that_traps_fails_each_item_with_trap() {
    let module = processing_with("trap");
    let sha256 = sha256_hex(&module);
    let custom = custom_nodes(&[&module]);
    let (report, output) = run(
        &custom,
        &pipeline(&sha256, json!({})),
        &["photo.png", "photo.jpg"],
    );
    assert_eq!(report.status, RunStatus::Complete);
    let codes: Vec<(&str, &str)> = report
        .failures
        .iter()
        .map(|failure| (failure.node_id.as_str(), failure.code.as_str()))
        .collect();
    assert_eq!(codes, [("custom", "trap"), ("custom", "trap")]);
    assert_eq!(output.files("output"), [] as [(String, Vec<u8>); 0]);
}

#[test]
fn a_module_that_never_returns_stops_when_its_fuel_runs_out() {
    let module = processing_with("spin");
    let sha256 = sha256_hex(&module);
    let custom = custom_nodes(&[&module]);
    let (report, output) = run(&custom, &pipeline(&sha256, json!({})), &["photo.png"]);
    assert_eq!(report.failures.len(), 1);
    assert_eq!(report.failures[0].code, "timeout");
    assert_eq!(report.failures[0].name.as_deref(), Some("photo.png"));
    assert_eq!(output.files("output"), [] as [(String, Vec<u8>); 0]);
}

#[test]
fn bytes_that_do_not_hash_to_the_expected_sha256_are_refused() {
    let module = invert();
    let mut custom = CustomNodes::new(host());
    let error = custom.load(&"a".repeat(64), &module).unwrap_err();
    assert_eq!(error.code(), "hash_mismatch");
    assert!(custom.is_empty());
    let error = custom
        .load(&sha256_hex(b"not wasm"), b"not wasm")
        .unwrap_err();
    assert_eq!(error.code(), "invalid_module");
}

#[test]
fn a_pipeline_whose_module_is_missing_is_refused_before_it_runs() {
    let module = invert();
    let sha256 = sha256_hex(&module);
    let valid = pipeline(&sha256, json!({}));
    let missing = vec![CustomNodeRef {
        id: "@test/invert@1.0.0".to_owned(),
        sha256: sha256.clone(),
    }];

    // Another module does not stand in for it.
    let custom = custom_nodes(&[&processing_with("trap")]);
    let refusal = custom.check(&valid).unwrap_err();
    assert_eq!(refusal, CustomNodeRefusal::Missing(missing.clone()));
    assert_eq!(refusal.code(), "custom_node_missing");
    assert!(refusal.to_string().contains(&sha256), "{refusal}");
    assert!(
        refusal.to_string().contains("@test/invert@1.0.0"),
        "{refusal}"
    );

    let output = MemoryOutput::new();
    let error = Engine::new(custom.registry())
        .run(
            &valid,
            &sources(&["photo.png"]),
            &output,
            &RunOptions::default(),
            &|_: &RunEvent| {},
        )
        .unwrap_err();
    assert_eq!(error, RunError::MissingCustomNodes(missing));
    assert_eq!(output.files("output"), [] as [(String, Vec<u8>); 0]);
}

#[test]
fn settings_the_manifest_refuses_are_refused_before_the_run() {
    let module = invert();
    let sha256 = sha256_hex(&module);
    let custom = custom_nodes(&[&module]);
    assert_eq!(
        custom.check(&pipeline(&sha256, json!({ "mix": 100 }))),
        Ok(())
    );
    for settings in [
        json!({ "mix": 101 }),
        json!({ "mix": "half" }),
        json!({ "strength": 1 }),
    ] {
        let refusal = custom
            .check(&pipeline(&sha256, settings.clone()))
            .unwrap_err();
        assert_eq!(refusal.code(), "bad_settings", "{settings}");
        assert!(
            matches!(&refusal, CustomNodeRefusal::Settings { node_id, .. } if node_id == "custom")
        );
    }
    // A run that was not checked first fails each item at the node with the same code.
    let (report, _) = run(
        &custom,
        &pipeline(&sha256, json!({ "mix": 101 })),
        &["photo.png"],
    );
    assert_eq!(report.failures.len(), 1);
    assert_eq!(report.failures[0].code, "bad_settings");
}

#[test]
fn one_set_of_modules_serves_many_runs_in_parallel() {
    let module = invert();
    let sha256 = sha256_hex(&module);
    let custom = Arc::new(custom_nodes(&[&module]));
    let valid = Arc::new(pipeline(&sha256, json!({})));
    let runs: Vec<_> = (0..3)
        .map(|_| {
            let custom = Arc::clone(&custom);
            let valid = Arc::clone(&valid);
            std::thread::spawn(move || {
                run(
                    &custom,
                    &valid,
                    &["photo.png", "photo.jpg", "alpha.png", "location.png"],
                )
            })
        })
        .collect();
    for handle in runs {
        let (report, output) = handle.join().unwrap();
        assert!(report.failures.is_empty(), "{:?}", report.failures);
        assert_eq!(output.files("output").len(), 4);
    }
    assert_eq!(custom.len(), 1);
}
