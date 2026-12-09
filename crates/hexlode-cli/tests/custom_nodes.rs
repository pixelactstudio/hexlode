//! Runs the `hexlode` binary on pipelines with custom nodes. The modules are written from the
//! engine's WebAssembly text fixture when the tests run, and a Hub is served from a thread.

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;

use assert_cmd::Command;
use hexlode_engine::ItemLimits;
use hexlode_engine::custom::sha256_hex;
use hexlode_engine::inspect::inspect_file;
use hexlode_format::ItemFormat;
use serde_json::{Value, json};
use tempfile::TempDir;

const INVERT: &str = include_str!("../../hexlode-engine/tests/fixtures/invert.wat");
const PROCESS_EXPORT: &str = r#"(export "hexlode_process" (func $invert))"#;
const HUB_ID: &str = "@test/invert@1.0.0";

/// The invert node: every colour becomes its opposite and alpha is kept.
fn invert() -> Vec<u8> {
    wat::parse_str(INVERT).expect("the invert module is valid WebAssembly text")
}

/// The same module with a function that traps behind `hexlode_process`.
fn trapping() -> Vec<u8> {
    let text = INVERT.replace(PROCESS_EXPORT, r#"(export "hexlode_process" (func $trap))"#);
    assert_ne!(text, INVERT);
    wat::parse_str(text).expect("the trapping module is valid WebAssembly text")
}

/// A `hexlode` command with no Hub from the environment and its own cache folder.
fn hexlode(cache: &Path) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_hexlode"));
    command
        .env_remove("HEXLODE_HUB_URL")
        .env("HEXLODE_CACHE_DIR", cache);
    command
}

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/conformance/fixtures")
        .join(name)
}

fn node(id: &str, node_type: &str, settings: Value) -> Value {
    let mut node = json!({ "id": id, "type": node_type, "position": { "x": 0, "y": 0 } });
    node["settings"] = settings;
    node
}

fn link(id: &str, source: &str, target: &str) -> Value {
    json!({ "id": id, "source": source, "sourcePort": "out", "target": target })
}

/// Files, then the custom node with this SHA-256 and settings, then Output.
fn write_pipeline(folder: &Path, sha256: &str, settings: Value) -> PathBuf {
    let text = json!({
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
    .to_string();
    let path = folder.join("pipeline.hexlode");
    fs::write(&path, text).unwrap();
    path
}

fn write_module(folder: &Path, name: &str, bytes: &[u8]) -> PathBuf {
    let path = folder.join(name);
    fs::write(&path, bytes).unwrap();
    path
}

fn stdout_json(output: &std::process::Output) -> Value {
    serde_json::from_slice(&output.stdout).unwrap()
}

fn close(actual: [u8; 4], expected: [u8; 4], tolerance: u8) -> bool {
    actual
        .iter()
        .zip(expected)
        .all(|(a, e)| a.abs_diff(e) <= tolerance)
}

/// Checks that `photo.png`, red on the left and blue on the right, came out inverted.
fn assert_inverted(path: &Path) {
    let file = inspect_file(&fs::read(path).unwrap(), &ItemLimits::default()).unwrap();
    assert_eq!(
        (file.format, file.width, file.height),
        (ItemFormat::Png, 48, 32)
    );
    let left = file.pixels.pixel(4, 16).unwrap();
    let right = file.pixels.pixel(44, 16).unwrap();
    assert!(close(left, [0, 255, 255, 255], 2), "{left:?}");
    assert!(close(right, [255, 255, 0, 255], 2), "{right:?}");
}

/// A Hub on this machine that answers each module path with the bytes it holds for that SHA-256,
/// and 404 otherwise. It records the paths it was asked for.
struct TestHub {
    url: String,
    requests: Arc<Mutex<Vec<String>>>,
}

impl TestHub {
    fn serve(modules: HashMap<String, Vec<u8>>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&requests);
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut request_line = String::new();
                if reader.read_line(&mut request_line).is_err() {
                    continue;
                }
                // Read the headers up to the blank line; the requests carry no body.
                loop {
                    let mut line = String::new();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) if line == "\r\n" || line == "\n" => break,
                        Ok(_) => {}
                    }
                }
                let path = request_line
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or_default()
                    .to_owned();
                seen.lock().unwrap().push(path.clone());
                let found = path
                    .strip_prefix("/v1/hub/nodes/")
                    .and_then(|rest| rest.strip_suffix("/module"))
                    .and_then(|sha256| modules.get(sha256));
                let (status, body): (&str, &[u8]) = match found {
                    Some(bytes) => ("200 OK", bytes),
                    None => ("404 Not Found", b"{\"error\":\"NOT_FOUND\"}"),
                };
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/wasm\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(body);
                let _ = stream.flush();
            }
        });
        Self { url, requests }
    }

    fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

#[test]
fn run_applies_a_custom_node_from_a_module_file() {
    let folder = TempDir::new().unwrap();
    let module = invert();
    let sha256 = sha256_hex(&module);
    let pipeline = write_pipeline(folder.path(), &sha256, json!({ "mix": 100 }));
    // A module the pipeline does not need may be given too.
    let unused = write_module(folder.path(), "trap.wasm", &trapping());
    let file = write_module(folder.path(), "invert.wasm", &module);
    let out = folder.path().join("out");
    hexlode(&folder.path().join("cache"))
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("--custom-node")
        .arg(&unused)
        .arg("--custom-node")
        .arg(&file)
        .arg("-o")
        .arg(&out)
        .assert()
        .code(0);
    assert_inverted(&out.join("photo.png"));
    // Nothing was cached without a Hub.
    assert!(!folder.path().join("cache").exists());
}

#[test]
fn run_names_the_custom_node_whose_module_was_not_given() {
    let folder = TempDir::new().unwrap();
    let sha256 = sha256_hex(&invert());
    let pipeline = write_pipeline(folder.path(), &sha256, json!({}));
    // A different module does not stand in for the one the pipeline requires.
    let other = write_module(folder.path(), "trap.wasm", &trapping());
    let out = folder.path().join("out");
    let output = hexlode(&folder.path().join("cache"))
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("--custom-node")
        .arg(&other)
        .args(["--json", "-o"])
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(3));
    let result = stdout_json(&output);
    assert_eq!(result["error"]["code"], "custom_node_missing");
    let message = result["error"]["message"].as_str().unwrap();
    assert!(
        message.contains(&format!("{HUB_ID} ({sha256})")),
        "{message}"
    );
    assert!(!out.exists());
}

#[test]
fn run_reports_the_items_a_trapping_module_failed() {
    let folder = TempDir::new().unwrap();
    let module = trapping();
    let pipeline = write_pipeline(folder.path(), &sha256_hex(&module), json!({}));
    let file = write_module(folder.path(), "trap.wasm", &module);
    let out = folder.path().join("out");
    let output = hexlode(&folder.path().join("cache"))
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("--custom-node")
        .arg(&file)
        .args(["--json", "-q", "-o"])
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let failures = stdout_json(&output)["report"]["failures"].clone();
    assert_eq!(failures[0]["nodeId"], "invert");
    assert_eq!(failures[0]["code"], "trap");
    assert!(!out.join("photo.png").exists());
}

#[test]
fn run_refuses_files_that_are_not_modules() {
    let folder = TempDir::new().unwrap();
    let bytes = b"not WebAssembly".to_vec();
    let pipeline = write_pipeline(folder.path(), &sha256_hex(&bytes), json!({}));
    let file = write_module(folder.path(), "broken.wasm", &bytes);
    let output = hexlode(&folder.path().join("cache"))
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("--custom-node")
        .arg(&file)
        .args(["--json", "-o"])
        .arg(folder.path().join("out"))
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(3));
    assert_eq!(stdout_json(&output)["error"]["code"], "invalid_module");

    let output = hexlode(&folder.path().join("cache"))
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("--custom-node")
        .arg(folder.path().join("missing.wasm"))
        .arg("-o")
        .arg(folder.path().join("out"))
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(4));
    assert!(!folder.path().join("out").exists());
}

#[test]
fn validate_checks_custom_node_settings_against_the_module() {
    let folder = TempDir::new().unwrap();
    let module = invert();
    let sha256 = sha256_hex(&module);
    let file = write_module(folder.path(), "invert.wasm", &module);
    let cache = folder.path().join("cache");

    // Without the module the settings cannot be checked; --native needs it.
    let pipeline = write_pipeline(folder.path(), &sha256, json!({ "mix": 101 }));
    let output = hexlode(&cache)
        .args(["validate", "--json"])
        .arg(&pipeline)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0));
    let result = stdout_json(&output);
    assert_eq!(
        result["missingCustomNodes"],
        json!([{ "id": HUB_ID, "sha256": sha256 }])
    );
    let output = hexlode(&cache)
        .args(["validate", "--native"])
        .arg(&pipeline)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(3));

    // With it, settings the manifest refuses fail with bad_settings.
    let output = hexlode(&cache)
        .args(["validate", "--json"])
        .arg(&pipeline)
        .arg("--custom-node")
        .arg(&file)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(3));
    assert_eq!(stdout_json(&output)["error"]["code"], "bad_settings");

    let pipeline = write_pipeline(folder.path(), &sha256, json!({ "mix": 40 }));
    let output = hexlode(&cache)
        .args(["validate", "--native", "--json"])
        .arg(&pipeline)
        .arg("--custom-node")
        .arg(&file)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(stdout_json(&output)["missingCustomNodes"], json!([]));
}

#[test]
fn run_downloads_a_module_from_the_hub_and_caches_it() {
    let folder = TempDir::new().unwrap();
    let cache = folder.path().join("cache");
    let module = invert();
    let sha256 = sha256_hex(&module);
    let hub = TestHub::serve(HashMap::from([(sha256.clone(), module.clone())]));
    let pipeline = write_pipeline(folder.path(), &sha256, json!({}));

    let out = folder.path().join("first");
    hexlode(&cache)
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .args(["--hub", &format!("{}/", hub.url), "-o"])
        .arg(&out)
        .assert()
        .code(0);
    assert_inverted(&out.join("photo.png"));
    assert_eq!(hub.requests(), [format!("/v1/hub/nodes/{sha256}/module")]);
    let cached = cache.join("custom-nodes").join(format!("{sha256}.wasm"));
    assert_eq!(fs::read(&cached).unwrap(), module);

    // The next run takes the module from the cache, even with no Hub listening. The Hub is
    // read from the environment this time.
    let out = folder.path().join("second");
    hexlode(&cache)
        .env("HEXLODE_HUB_URL", "http://127.0.0.1:9")
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("-o")
        .arg(&out)
        .assert()
        .code(0);
    assert_inverted(&out.join("photo.png"));
    assert_eq!(hub.requests().len(), 1);
}

#[test]
fn hub_downloads_must_match_the_sha256_the_pipeline_requires() {
    let folder = TempDir::new().unwrap();
    let cache = folder.path().join("cache");
    let sha256 = sha256_hex(&invert());
    // The Hub sends other bytes under the module's hash.
    let hub = TestHub::serve(HashMap::from([(sha256.clone(), trapping())]));
    let pipeline = write_pipeline(folder.path(), &sha256, json!({}));
    let out = folder.path().join("out");
    let output = hexlode(&cache)
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .args(["--hub", &hub.url, "--json", "-o"])
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(3));
    assert_eq!(stdout_json(&output)["error"]["code"], "hash_mismatch");
    assert!(
        !cache
            .join("custom-nodes")
            .join(format!("{sha256}.wasm"))
            .exists()
    );
    assert!(!out.exists());
}

#[test]
fn a_module_the_hub_does_not_have_is_missing() {
    let folder = TempDir::new().unwrap();
    let sha256 = sha256_hex(&invert());
    let hub = TestHub::serve(HashMap::new());
    let pipeline = write_pipeline(folder.path(), &sha256, json!({}));
    let output = hexlode(&folder.path().join("cache"))
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .args(["--hub", &hub.url, "--json", "-o"])
        .arg(folder.path().join("out"))
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(3));
    let error = &stdout_json(&output)["error"];
    assert_eq!(error["code"], "custom_node_missing");
    assert!(error["message"].as_str().unwrap().contains(&sha256));
    assert_eq!(hub.requests().len(), 1);
}

#[test]
fn hubs_must_be_https_unless_they_are_on_this_machine() {
    let folder = TempDir::new().unwrap();
    let pipeline = write_pipeline(folder.path(), &sha256_hex(&invert()), json!({}));
    let output = hexlode(&folder.path().join("cache"))
        .arg("validate")
        .arg(&pipeline)
        .args(["--hub", "http://hub.example.com", "--json"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert_eq!(stdout_json(&output)["error"]["code"], "invalid_hub_url");
}
