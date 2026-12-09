//! Starts `hexlode mcp` and speaks JSON-RPC to it over stdin and stdout, as an MCP client does.

use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use assert_cmd::Command;
use hexlode_engine::ItemLimits;
use hexlode_engine::custom::sha256_hex;
use hexlode_engine::inspect::inspect_file;
use hexlode_format::ItemFormat;
use serde_json::{Value, json};
use tempfile::TempDir;

const WAIT: Duration = Duration::from_secs(90);

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/conformance/fixtures")
        .join(name)
}

fn convert_pipeline() -> String {
    let node = |id: &str, node_type: &str, settings: Value| json!({ "id": id, "type": node_type, "settings": settings, "position": { "x": 0, "y": 0 } });
    json!({
        "format": "hexlode-pipeline",
        "version": 2,
        "name": "To WebP",
        "pipeline": {
            "nodes": [
                node("files", "files", json!({})),
                node("convert", "convert", json!({ "format": "webp" })),
                node("output", "output", json!({})),
            ],
            "connections": [
                { "id": "a", "source": "files", "sourcePort": "out", "target": "convert" },
                { "id": "b", "source": "convert", "sourcePort": "out", "target": "output" },
            ],
        },
    })
    .to_string()
}

fn text(path: &Path) -> String {
    path.to_str().unwrap().to_owned()
}

/// A client on the server's stdin and stdout. The server is killed if a test fails.
struct Client {
    child: Child,
    stdin: Option<ChildStdin>,
    messages: Receiver<Value>,
    next_id: u64,
}

impl Drop for Client {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Client {
    fn start(allowed: &Path) -> Self {
        let mut child = std::process::Command::new(env!("CARGO_BIN_EXE_hexlode"))
            .arg("mcp")
            .arg("--allow")
            .arg(allowed)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().unwrap();
        let (sender, messages) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                // Every line on stdout must be a JSON-RPC message.
                let message: Value =
                    serde_json::from_str(&line).expect("stdout carries only JSON-RPC");
                if sender.send(message).is_err() {
                    break;
                }
            }
        });
        Self {
            child,
            stdin,
            messages,
            next_id: 1,
        }
    }

    fn send(&mut self, message: &Value) {
        let stdin = self.stdin.as_mut().unwrap();
        writeln!(stdin, "{message}").unwrap();
        stdin.flush().unwrap();
    }

    /// Sends a request and returns the response with its id, skipping notifications.
    fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        let mut request = json!({ "jsonrpc": "2.0", "id": id, "method": method });
        request["params"] = params;
        self.send(&request);
        let deadline = Instant::now() + WAIT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let message = self
                .messages
                .recv_timeout(left)
                .unwrap_or_else(|_| panic!("no response to {method} within {WAIT:?}"));
            if message["id"] == id {
                return message;
            }
        }
    }

    /// Calls a tool and returns its result.
    fn call(&mut self, tool: &str, arguments: Value) -> Value {
        let mut params = json!({ "name": tool });
        params["arguments"] = arguments;
        let response = self.request("tools/call", params);
        assert!(response.get("error").is_none(), "{response}");
        response["result"].clone()
    }

    fn close(&mut self) -> std::process::ExitStatus {
        drop(self.stdin.take());
        let deadline = Instant::now() + WAIT;
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status;
            }
            assert!(
                Instant::now() < deadline,
                "the server did not stop when stdin closed"
            );
            thread::sleep(Duration::from_millis(50));
        }
    }
}

#[test]
fn mcp_lists_checks_runs_and_inspects_inside_the_allowed_folder() {
    let allowed = TempDir::new().unwrap();
    let outside = TempDir::new().unwrap();
    let photo = allowed.path().join("photo.jpg");
    fs::copy(fixture("photo.jpg"), &photo).unwrap();
    fs::copy(fixture("photo.jpg"), outside.path().join("photo.jpg")).unwrap();
    let out = allowed.path().join("out");
    let mut client = Client::start(allowed.path());

    let initialized = client.request(
        "initialize",
        json!({
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": { "name": "hexlode-test", "version": "0.0.0" },
        }),
    );
    assert_eq!(initialized["result"]["serverInfo"]["name"], "hexlode");
    assert!(initialized["result"]["capabilities"]["tools"].is_object());
    client.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));

    let listed = client.request("tools/list", json!({}));
    let tools = listed["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "list_nodes",
            "validate_pipeline",
            "run_pipeline",
            "inspect_image"
        ]
    );
    let run_tool = tools
        .iter()
        .find(|tool| tool["name"] == "run_pipeline")
        .unwrap();
    assert_eq!(
        run_tool["inputSchema"]["required"],
        json!(["pipeline", "inputs", "output"])
    );

    let nodes = client.call("list_nodes", json!({}));
    let convert = nodes["structuredContent"]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["type"] == "convert")
        .unwrap()
        .clone();
    assert_eq!(convert["native"], true);
    assert!(convert["settingsSchema"]["properties"]["format"].is_object());

    let validation = client.call(
        "validate_pipeline",
        json!({ "pipeline": convert_pipeline() }),
    );
    assert_eq!(validation["isError"], false);
    assert_eq!(validation["structuredContent"]["valid"], true);
    assert_eq!(validation["structuredContent"]["nodes"], 3);
    let refused = client.call("validate_pipeline", json!({ "pipeline": "{ not json" }));
    assert_eq!(refused["isError"], true);
    assert_eq!(
        refused["structuredContent"]["error"]["code"],
        "not_pipeline_file"
    );

    let run = client.call(
        "run_pipeline",
        json!({ "pipeline": convert_pipeline(), "inputs": [text(&photo)], "output": text(&out) }),
    );
    assert_eq!(run["isError"], false, "{run}");
    let result = &run["structuredContent"];
    assert_eq!(result["exitCode"], 0);
    assert_eq!(result["status"], "complete");
    let delivered = PathBuf::from(result["delivered"][0]["path"].as_str().unwrap());
    assert_eq!(delivered.file_name().unwrap(), "photo.webp");
    let decoded = inspect_file(&fs::read(&delivered).unwrap(), &ItemLimits::default()).unwrap();
    assert_eq!(
        (decoded.format, decoded.width, decoded.height),
        (ItemFormat::Webp, 48, 32)
    );

    let inspected = client.call("inspect_image", json!({ "path": text(&photo) }));
    assert_eq!(inspected["structuredContent"]["format"], "jpeg");
    assert_eq!(inspected["structuredContent"]["width"], 48);

    // Paths outside the allowed folder are refused, and nothing is written.
    let escape = client.call(
        "run_pipeline",
        json!({
            "pipeline": convert_pipeline(),
            "inputs": [text(&outside.path().join("photo.jpg"))],
            "output": text(&allowed.path().join("escaped")),
        }),
    );
    assert_eq!(escape["isError"], true);
    assert_eq!(
        escape["structuredContent"]["error"]["code"],
        "path_not_allowed"
    );
    assert!(!allowed.path().join("escaped").exists());
    let escape = client.call(
        "run_pipeline",
        json!({ "pipeline": convert_pipeline(), "inputs": [text(&photo)], "output": text(&outside.path().join("out")) }),
    );
    assert_eq!(
        escape["structuredContent"]["error"]["code"],
        "path_not_allowed"
    );
    assert!(!outside.path().join("out").exists());
    let escape = client.call(
        "inspect_image",
        json!({ "path": text(&allowed.path().join("..").join(outside.path().file_name().unwrap()).join("photo.jpg")) }),
    );
    assert_eq!(
        escape["structuredContent"]["error"]["code"],
        "path_not_allowed"
    );

    let unknown = client.request(
        "tools/call",
        json!({ "name": "delete_everything", "arguments": {} }),
    );
    assert!(unknown["error"].is_object());

    assert_eq!(client.close().code(), Some(0));
}

/// Files, then the custom node with this SHA-256, then Output.
fn custom_pipeline(sha256: &str) -> String {
    let node = |id: &str, node_type: &str| json!({ "id": id, "type": node_type, "settings": {}, "position": { "x": 0, "y": 0 } });
    json!({
        "format": "hexlode-pipeline",
        "version": 2,
        "name": "Invert",
        "pipeline": {
            "nodes": [node("files", "files"), node("invert", &format!("custom:{sha256}")), node("output", "output")],
            "connections": [
                { "id": "a", "source": "files", "sourcePort": "out", "target": "invert" },
                { "id": "b", "source": "invert", "sourcePort": "out", "target": "output" },
            ],
        },
        "requires": { "customNodes": [{ "id": "@test/invert@1.0.0", "sha256": sha256 }] },
    })
    .to_string()
}

#[test]
fn mcp_runs_custom_nodes_from_modules_inside_the_allowed_folder() {
    let allowed = TempDir::new().unwrap();
    let outside = TempDir::new().unwrap();
    let module = wat::parse_str(include_str!(
        "../../hexlode-engine/tests/fixtures/invert.wat"
    ))
    .unwrap();
    let sha256 = sha256_hex(&module);
    let inside = allowed.path().join("invert.wasm");
    fs::write(&inside, &module).unwrap();
    fs::write(outside.path().join("invert.wasm"), &module).unwrap();
    let photo = allowed.path().join("photo.png");
    fs::copy(fixture("photo.png"), &photo).unwrap();
    let pipeline = custom_pipeline(&sha256);
    let mut client = Client::start(allowed.path());
    client.request(
        "initialize",
        json!({
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": { "name": "hexlode-test", "version": "0.0.0" },
        }),
    );
    client.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));

    let validation = client.call("validate_pipeline", json!({ "pipeline": pipeline }));
    assert_eq!(
        validation["structuredContent"]["missingCustomNodes"][0]["sha256"],
        sha256.as_str()
    );
    let validation = client.call(
        "validate_pipeline",
        json!({ "pipeline": pipeline, "customNodes": [text(&inside)] }),
    );
    assert_eq!(
        validation["structuredContent"]["missingCustomNodes"],
        json!([])
    );

    // The server was started without --hub, so a module not given is missing.
    let out = allowed.path().join("out");
    let missing = client.call(
        "run_pipeline",
        json!({ "pipeline": pipeline, "inputs": [text(&photo)], "output": text(&out) }),
    );
    assert_eq!(missing["isError"], true);
    assert_eq!(
        missing["structuredContent"]["error"]["code"],
        "custom_node_missing"
    );
    let escape = client.call(
        "run_pipeline",
        json!({
            "pipeline": pipeline,
            "inputs": [text(&photo)],
            "output": text(&out),
            "customNodes": [text(&outside.path().join("invert.wasm"))],
        }),
    );
    assert_eq!(
        escape["structuredContent"]["error"]["code"],
        "path_not_allowed"
    );
    assert!(!out.exists());

    let run = client.call(
        "run_pipeline",
        json!({ "pipeline": pipeline, "inputs": [text(&photo)], "output": text(&out), "customNodes": [text(&inside)] }),
    );
    assert_eq!(run["isError"], false, "{run}");
    let delivered = PathBuf::from(
        run["structuredContent"]["delivered"][0]["path"]
            .as_str()
            .unwrap(),
    );
    let decoded = inspect_file(&fs::read(&delivered).unwrap(), &ItemLimits::default()).unwrap();
    assert_eq!(
        (decoded.format, decoded.width, decoded.height),
        (ItemFormat::Png, 48, 32)
    );
    // Red on the left half becomes cyan.
    let left = decoded.pixels.pixel(4, 16).unwrap();
    assert!(left[0] <= 2 && left[1] >= 253 && left[2] >= 253, "{left:?}");

    assert_eq!(client.close().code(), Some(0));
}

#[test]
fn mcp_refuses_allowed_folders_that_do_not_exist() {
    let folder = TempDir::new().unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_hexlode"))
        .arg("mcp")
        .arg("--allow")
        .arg(folder.path().join("missing"))
        .write_stdin("")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert_eq!(String::from_utf8_lossy(&output.stdout), "");
    assert!(
        String::from_utf8(output.stderr)
            .unwrap()
            .contains("cannot be allowed")
    );
}
