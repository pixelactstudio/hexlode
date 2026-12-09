//! Runs real pipelines on the conformance fixtures and checks the engine's order of work,
//! skipping, failures, combining nodes and deliveries.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use hexlode_engine::inspect::inspect_file;
use hexlode_engine::output::DeliveryFile;
use hexlode_engine::{
    Engine, ItemFailure, ItemLimits, ItemStatus, MemoryOutput, Node, NodeContext, NodeError,
    NodeInput, NodeResult, Registry, RunEvent, RunOptions, RunStatus, SourceItem,
};
use hexlode_format::{NodeSettings, PipelineFile, ValidPipeline};
use serde_json::{Value, json};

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

fn link(id: &str, source: &str, port: &str, target: &str) -> Value {
    json!({ "id": id, "source": source, "sourcePort": port, "target": target })
}

fn pipeline(nodes: Value, connections: Value) -> ValidPipeline {
    let mut file = json!({ "format": "hexlode-pipeline", "version": 2, "name": "Test" });
    file["pipeline"] = json!({});
    file["pipeline"]["nodes"] = nodes;
    file["pipeline"]["connections"] = connections;
    PipelineFile::import(&file.to_string()).unwrap()
}

struct Recorded {
    events: Arc<Mutex<Vec<RunEvent>>>,
}

impl Recorded {
    fn new() -> Self {
        Self {
            events: Arc::new(Mutex::new(Vec::new())),
        }
    }

    fn sink(&self) -> impl Fn(&RunEvent) + Send + Sync + use<> {
        let events = self.events.clone();
        move |event: &RunEvent| events.lock().unwrap().push(event.clone())
    }

    fn types(&self) -> Vec<String> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .map(|event| {
                serde_json::to_value(event).unwrap()["type"]
                    .as_str()
                    .unwrap()
                    .to_owned()
            })
            .collect()
    }

    fn statuses(&self, node_id: &str) -> Vec<ItemStatus> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|event| match event {
                RunEvent::NodeItem {
                    node_id: id,
                    status,
                    ..
                } if id == node_id => Some(*status),
                _ => None,
            })
            .collect()
    }
}

#[test]
fn events_follow_the_browser_order() {
    let valid = pipeline(
        json!([
            node("files", "files", json!({})),
            node("rename", "rename", json!({ "template": "{name}-copy" })),
            node("output", "output", json!({})),
        ]),
        json!([
            link("a", "files", "out", "rename"),
            link("b", "rename", "out", "output")
        ]),
    );
    let recorded = Recorded::new();
    let output = MemoryOutput::new();
    let report = Engine::builtin()
        .run(
            &valid,
            &sources(&["photo.jpg"]),
            &output,
            &RunOptions::default(),
            &recorded.sink(),
        )
        .unwrap();
    assert_eq!(report.status, RunStatus::Complete);
    assert_eq!(
        recorded.types(),
        [
            "run-started",
            "node-item",
            "connection-item",
            "node-item",
            "connection-item",
            "node-item",
            "item-finished",
            "delivery-ready",
            "run-finished",
        ]
    );
    // An unchanged JPEG is saved byte for byte under its new name.
    let files = output.files("output");
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].0, "photo-copy.jpg");
    assert_eq!(files[0].1, fs::read(fixture("photo.jpg")).unwrap());
}

#[test]
fn items_skip_nodes_that_do_not_accept_them() {
    let valid = pipeline(
        json!([
            node("files", "files", json!({})),
            node("convert", "convert", json!({ "format": "jpeg" })),
            node("optimize", "optimize-png", json!({})),
        ]),
        json!([
            link("a", "files", "out", "convert"),
            link("b", "convert", "out", "optimize")
        ]),
    );
    let recorded = Recorded::new();
    let report = Engine::builtin()
        .run(
            &valid,
            &sources(&["photo.png"]),
            &MemoryOutput::new(),
            &RunOptions::default(),
            &recorded.sink(),
        )
        .unwrap();
    assert_eq!(recorded.statuses("convert"), [ItemStatus::Processed]);
    assert_eq!(recorded.statuses("optimize"), [ItemStatus::Skipped]);
    assert_eq!(report.failures, [] as [ItemFailure; 0]);
    let optimize = report
        .nodes
        .iter()
        .find(|counts| counts.node_id == "optimize")
        .unwrap();
    assert_eq!(
        (optimize.processed, optimize.skipped, optimize.failed),
        (0, 1, 0)
    );
}

#[test]
fn unimplemented_nodes_fail_their_items_and_other_branches_go_on() {
    let valid = pipeline(
        json!([
            node("files", "files", json!({})),
            node(
                "filter",
                "filter",
                json!({ "rules": [{ "id": "png", "field": "format", "operator": "is", "formats": ["png"] }] })
            ),
            node("palette", "palette", json!({})),
            node("output", "output", json!({})),
        ]),
        json!([
            link("a", "files", "out", "filter"),
            link("b", "filter", "png", "palette"),
            link("c", "filter", "else", "output"),
        ]),
    );
    // A build without Palette: its factory makes no node, so the type falls back to
    // `NotImplemented`.
    let mut registry = Registry::builtin();
    registry.register("palette", |_| None);
    let report = Engine::new(registry)
        .run(
            &valid,
            &sources(&["photo.jpg", "location.png"]),
            &MemoryOutput::new(),
            &RunOptions::default(),
            &|_: &RunEvent| {},
        )
        .unwrap();
    assert_eq!(report.status, RunStatus::Complete);
    assert_eq!(report.failures.len(), 1);
    let failure = &report.failures[0];
    assert_eq!(
        (failure.node_id.as_str(), failure.code.as_str()),
        ("palette", "not_implemented")
    );
    assert_eq!(failure.source, Some(1));
    assert_eq!(failure.name.as_deref(), Some("location.png"));
    let delivered: Vec<&str> = report.deliveries[0]
        .files
        .iter()
        .map(|file| file.name.as_str())
        .collect();
    assert_eq!(delivered, ["photo.jpg"]);
}

/// A combining node that passes its inputs on in reverse order.
struct Reverse;

impl Node for Reverse {
    fn run(
        &self,
        input: NodeInput<'_>,
        _context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::All { count, .. } = input else {
            return Err(NodeError::new("wrong_item", "Reverse combines items."));
        };
        Ok((0..count)
            .rev()
            .map(|input| NodeResult::Passed {
                port: "out".to_owned(),
                input,
            })
            .collect())
    }
}

#[test]
fn combining_nodes_pass_items_on_by_reference() {
    let mut registry = Registry::builtin();
    registry.register("deduplicate", |settings| match settings {
        NodeSettings::Deduplicate(_) => Some(Box::new(Reverse) as Box<dyn Node>),
        _ => None,
    });
    let valid = pipeline(
        json!([
            node("files", "files", json!({})),
            node("combine", "deduplicate", json!({})),
            node("output", "output", json!({})),
            node("direct", "output", json!({})),
        ]),
        json!([
            link("a", "files", "out", "combine"),
            link("b", "combine", "out", "output"),
            link("c", "files", "out", "direct"),
        ]),
    );
    let recorded = Recorded::new();
    let output = MemoryOutput::new();
    let report = Engine::new(registry)
        .run(
            &valid,
            &sources(&["photo.jpg", "location.png", "photo.png"]),
            &output,
            &RunOptions::default(),
            &recorded.sink(),
        )
        .unwrap();
    assert!(report.failures.is_empty(), "{:?}", report.failures);
    // The direct Output does not wait for the combining node; the other one does.
    let delivered: Vec<String> = report
        .deliveries
        .iter()
        .map(|delivery| delivery.node_id.clone())
        .collect();
    assert_eq!(delivered, ["direct", "output"]);
    // Passed items keep their order and their sources.
    let combined = &report.deliveries[1];
    let names: Vec<(&str, Option<usize>)> = combined
        .files
        .iter()
        .map(|file| (file.name.as_str(), file.source))
        .collect();
    assert_eq!(
        names,
        [
            ("photo.jpg", Some(0)),
            ("location.png", Some(1)),
            ("photo.png", Some(2))
        ]
    );
    assert_eq!(recorded.statuses("combine"), [ItemStatus::Processed]);
    // Output saw each passed item with its source.
    let sources_at_output: Vec<Option<usize>> = recorded
        .events
        .lock()
        .unwrap()
        .iter()
        .filter_map(|event| match event {
            RunEvent::NodeItem {
                node_id, source, ..
            } if node_id == "output" => Some(*source),
            _ => None,
        })
        .collect();
    assert_eq!(sources_at_output, [Some(2), Some(1), Some(0)]);
}

#[test]
fn cancelled_runs_stop_before_any_item() {
    let valid = pipeline(
        json!([
            node("files", "files", json!({})),
            node("output", "output", json!({}))
        ]),
        json!([link("a", "files", "out", "output")]),
    );
    let options = RunOptions {
        cancel: Arc::new(AtomicBool::new(true)),
        ..RunOptions::default()
    };
    let recorded = Recorded::new();
    let report = Engine::builtin()
        .run(
            &valid,
            &sources(&["photo.jpg"]),
            &MemoryOutput::new(),
            &options,
            &recorded.sink(),
        )
        .unwrap();
    assert_eq!(report.status, RunStatus::Cancelled);
    assert!(!recorded.types().contains(&"item-finished".to_owned()));
    assert_eq!(report.deliveries[0].files, [] as [DeliveryFile; 0]);
}

#[test]
fn resized_images_are_encoded_in_their_own_format() {
    let valid = pipeline(
        json!([
            node("files", "files", json!({})),
            node("resize", "resize", json!({ "mode": "width", "width": 24 })),
            node("output", "output", json!({})),
        ]),
        json!([
            link("a", "files", "out", "resize"),
            link("b", "resize", "out", "output")
        ]),
    );
    let output = MemoryOutput::new();
    let report = Engine::builtin()
        .run(
            &valid,
            &sources(&["photo.png", "alpha.png"]),
            &output,
            &RunOptions::default(),
            &|_: &RunEvent| {},
        )
        .unwrap();
    assert!(report.failures.is_empty(), "{:?}", report.failures);
    let files = output.files("output");
    let names: Vec<&str> = files.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, ["photo.png", "alpha.png"]);
    for (_, bytes) in &files {
        let file = inspect_file(bytes, &ItemLimits::default()).unwrap();
        assert_eq!(
            (file.format.as_str(), file.width, file.height),
            ("png", 24, 16)
        );
    }
    let alpha = inspect_file(&files[1].1, &ItemLimits::default()).unwrap();
    assert!(
        alpha.pixels.pixel(4, 2).unwrap()[3] < 16,
        "the top half stays transparent"
    );
    assert_eq!(alpha.pixels.pixel(4, 13).unwrap()[3], 255);
}
