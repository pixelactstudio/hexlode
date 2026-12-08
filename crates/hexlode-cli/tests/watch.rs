//! Starts `hexlode watch` on a temporary folder, drops a fixture in, reads what it delivers, and
//! stops it with Ctrl-C.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use assert_cmd::Command;
use hexlode_engine::ItemLimits;
use hexlode_engine::inspect::inspect_file;
use hexlode_format::ItemFormat;
use serde_json::{Value, json};
use tempfile::TempDir;

/// Generous, because CI machines can be slow to start a watcher and run a pipeline.
const WAIT: Duration = Duration::from_secs(90);

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/conformance/fixtures")
        .join(name)
}

fn convert_pipeline(folder: &Path) -> PathBuf {
    let node = |id: &str, node_type: &str, settings: Value| json!({ "id": id, "type": node_type, "settings": settings, "position": { "x": 0, "y": 0 } });
    let text = json!({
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
    });
    let path = folder.join("pipeline.hexlode");
    fs::write(&path, text.to_string()).unwrap();
    path
}

fn os<T: AsRef<OsStr> + ?Sized>(text: &T) -> OsString {
    text.as_ref().to_owned()
}

/// Kills the watcher if a test fails before it stops it.
struct Watcher {
    child: Child,
    lines: Receiver<Value>,
}

impl Drop for Watcher {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Watcher {
    fn start(arguments: &[OsString]) -> Self {
        let mut child = std::process::Command::new(env!("CARGO_BIN_EXE_hexlode"))
            .arg("watch")
            .args(arguments)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap();
        let stdout = child.stdout.take().unwrap();
        let (sender, lines) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                let value: Value = serde_json::from_str(&line).unwrap_or(Value::String(line));
                if sender.send(value).is_err() {
                    break;
                }
            }
        });
        Self { child, lines }
    }

    /// The next JSON line of this type, skipping others.
    fn next(&self, kind: &str) -> Value {
        let deadline = Instant::now() + WAIT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let line = self
                .lines
                .recv_timeout(left)
                .unwrap_or_else(|_| panic!("no `{kind}` line within {WAIT:?}"));
            if line["type"] == kind {
                return line;
            }
        }
    }

    #[cfg(unix)]
    fn interrupt(&self) {
        let status = std::process::Command::new("kill")
            .args(["-INT", &self.child.id().to_string()])
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn wait(&mut self) -> std::process::ExitStatus {
        let deadline = Instant::now() + WAIT;
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status;
            }
            assert!(Instant::now() < deadline, "the watcher did not stop");
            thread::sleep(Duration::from_millis(50));
        }
    }
}

#[cfg(unix)]
#[test]
fn watch_runs_new_files_once_and_stops_on_interrupt() {
    let folder = TempDir::new().unwrap();
    let inbox = folder.path().join("inbox");
    fs::create_dir(&inbox).unwrap();
    fs::copy(fixture("photo.png"), inbox.join("before.png")).unwrap();
    let out = folder.path().join("out");
    let state = folder.path().join("state.json");
    let pipeline = convert_pipeline(folder.path());

    let mut watcher = Watcher::start(&[
        os(&pipeline),
        os(&inbox),
        os("-o"),
        os(&out),
        os("--json"),
        os("--settle"),
        os("200"),
        os("--state"),
        os(&state),
    ]);
    let watching = watcher.next("watching");
    assert_eq!(watching["pipeline"], "To WebP");
    assert_eq!(watching["recursive"], false);

    fs::copy(fixture("photo.jpg"), inbox.join("new.jpg")).unwrap();
    let file = watcher.next("file");
    assert_eq!(file["name"], "new.jpg");
    assert_eq!(file["status"], "done");
    let delivered = PathBuf::from(file["outputs"][0].as_str().unwrap());
    assert_eq!(delivered.file_name().unwrap(), "new.webp");
    let decoded = inspect_file(&fs::read(&delivered).unwrap(), &ItemLimits::default()).unwrap();
    assert_eq!(
        (decoded.format, decoded.width, decoded.height),
        (ItemFormat::Webp, 48, 32)
    );

    watcher.interrupt();
    let stopped = watcher.next("stopped");
    assert_eq!(
        (stopped["files"].as_u64(), stopped["failed"].as_u64()),
        (Some(1), Some(0))
    );
    assert_eq!(watcher.wait().code(), Some(0));

    // The file that was there before is left alone, and only the delivered file is in the
    // output folder: its staging folder is gone.
    let delivered_names: Vec<String> = fs::read_dir(&out)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(delivered_names, ["new.webp"]);
    let remembered: Value = serde_json::from_slice(&fs::read(&state).unwrap()).unwrap();
    let size = fs::metadata(inbox.join("new.jpg")).unwrap().len();
    assert_eq!(remembered["files"]["new.jpg"]["size"].as_u64(), Some(size));
    assert!(remembered["files"].get("before.png").is_none());
}

#[cfg(unix)]
#[test]
fn watch_runs_existing_files_unless_the_state_file_lists_them() {
    let folder = TempDir::new().unwrap();
    let inbox = folder.path().join("inbox");
    fs::create_dir_all(inbox.join("nested")).unwrap();
    fs::copy(fixture("photo.png"), inbox.join("a.png")).unwrap();
    fs::copy(fixture("photo.png"), inbox.join("nested/b.png")).unwrap();
    let out = inbox.join("done");
    let state = folder.path().join("state.json");
    let pipeline = convert_pipeline(folder.path());
    let arguments = [
        os(&pipeline),
        os(&inbox),
        os("-o"),
        os(&out),
        os("--exclude"),
        os(&out),
        os("--recursive"),
        os("--existing"),
        os("--json"),
        os("--settle"),
        os("200"),
        os("--state"),
        os(&state),
    ];

    let mut watcher = Watcher::start(&arguments);
    watcher.next("watching");
    let mut names = vec![
        watcher.next("file")["name"].as_str().unwrap().to_owned(),
        watcher.next("file")["name"].as_str().unwrap().to_owned(),
    ];
    names.sort();
    assert_eq!(names, ["a.png", "nested/b.png"]);
    // Outputs inside the watched folder are excluded, so they are never run again.
    assert!(out.join("nested/b.webp").is_file());
    watcher.interrupt();
    assert_eq!(watcher.next("stopped")["files"], 2);
    assert_eq!(watcher.wait().code(), Some(0));

    // A second session with the same state file has nothing left to run.
    let mut watcher = Watcher::start(&arguments);
    watcher.next("watching");
    thread::sleep(Duration::from_secs(2));
    watcher.interrupt();
    assert_eq!(watcher.next("stopped")["files"], 0);
    assert_eq!(watcher.wait().code(), Some(0));
}

#[test]
fn watch_refuses_an_output_folder_inside_the_watched_folder() {
    let folder = TempDir::new().unwrap();
    let inbox = folder.path().join("inbox");
    fs::create_dir(&inbox).unwrap();
    let pipeline = convert_pipeline(folder.path());
    let output = Command::new(env!("CARGO_BIN_EXE_hexlode"))
        .arg("watch")
        .arg(&pipeline)
        .arg(&inbox)
        .arg("-o")
        .arg(inbox.join("out"))
        .arg("--json")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    let failure: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(failure["error"]["code"], "output_inside_folder");
    assert!(!inbox.join("out").exists());

    Command::new(env!("CARGO_BIN_EXE_hexlode"))
        .arg("watch")
        .arg(&pipeline)
        .arg(&inbox)
        .arg("-o")
        .arg(&inbox)
        .arg("--exclude")
        .arg(&inbox)
        .assert()
        .code(2);
    Command::new(env!("CARGO_BIN_EXE_hexlode"))
        .arg("watch")
        .arg(&pipeline)
        .arg(folder.path().join("missing"))
        .arg("-o")
        .arg(folder.path().join("out"))
        .assert()
        .code(4);
}
