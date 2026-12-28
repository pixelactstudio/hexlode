//! Runs the `hexlode` binary on the conformance fixtures and decodes what it writes.

use std::fs;
use std::path::{Path, PathBuf};

use assert_cmd::Command;
use hexlode_engine::ItemLimits;
use hexlode_engine::inspect::{InspectedFile, inspect_file};
use hexlode_format::{ItemFormat, PipelineFile, link_payload};
use serde_json::{Value, json};
use tempfile::TempDir;

fn hexlode() -> Command {
    Command::new(env!("CARGO_BIN_EXE_hexlode"))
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

fn pipeline_text(name: &str, nodes: &Value, connections: &Value) -> String {
    json!({
        "format": "hexlode-pipeline",
        "version": 2,
        "name": name,
        "pipeline": { "nodes": nodes, "connections": connections },
    })
    .to_string()
}

fn write_pipeline(folder: &Path, nodes: &Value, connections: &Value) -> PathBuf {
    let path = folder.join("pipeline.json");
    fs::write(&path, pipeline_text("Test", nodes, connections)).unwrap();
    path
}

/// Files straight into an Output node.
fn copy_pipeline(folder: &Path) -> PathBuf {
    write_pipeline(
        folder,
        &json!([
            node("files", "files", json!({})),
            node("output", "output", json!({}))
        ]),
        &json!([link("a", "files", "output")]),
    )
}

fn convert_pipeline(folder: &Path) -> PathBuf {
    write_pipeline(
        folder,
        &json!([
            node("files", "files", json!({})),
            node("convert", "convert", json!({ "format": "webp" })),
            node("output", "output", json!({})),
        ]),
        &json!([
            link("a", "files", "convert"),
            link("b", "convert", "output")
        ]),
    )
}

fn inspect(path: &Path) -> InspectedFile {
    inspect_file(&fs::read(path).unwrap(), &ItemLimits::default()).unwrap()
}

/// Every file under a folder, as paths relative to it with `/` between segments.
fn tree(root: &Path) -> Vec<String> {
    fn walk(root: &Path, folder: &Path, files: &mut Vec<String>) {
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(root, &path, files);
            } else {
                let relative = path.strip_prefix(root).unwrap();
                let parts: Vec<String> = relative
                    .components()
                    .map(|part| part.as_os_str().to_string_lossy().into_owned())
                    .collect();
                files.push(parts.join("/"));
            }
        }
    }
    let mut files = Vec::new();
    walk(root, root, &mut files);
    files.sort();
    files
}

fn stdout_json(output: &std::process::Output) -> Value {
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn nodes_lists_the_catalogue_with_native_support() {
    let output = hexlode().args(["nodes", "--json"]).output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let rows = stdout_json(&output);
    let rows = rows.as_array().unwrap();
    assert_eq!(rows.len(), 33);
    let native = |node_type: &str| {
        rows.iter().find(|row| row["type"] == node_type).unwrap()["native"]
            .as_bool()
            .unwrap()
    };
    assert!(native("resize"));
    assert!(native("convert"));
    assert!(native("palette"));
    let count = rows.iter().filter(|row| row["native"] == true).count();

    let output = hexlode().arg("nodes").output().unwrap();
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(text.contains(&format!("{count} of 33 node types run natively.")));
}

#[test]
fn validate_reads_files_and_links() {
    let folder = TempDir::new().unwrap();
    let path = convert_pipeline(folder.path());
    let output = hexlode().arg("validate").arg(&path).output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let text = String::from_utf8(output.stdout).unwrap();
    assert_eq!(text, "Test is valid: 3 nodes, 2 connections.\n");

    let file = PipelineFile::import(&fs::read_to_string(&path).unwrap())
        .unwrap()
        .file;
    let url = format!(
        "https://hexlode.app/tools/shared#{}",
        link_payload(&file).unwrap()
    );
    let output = hexlode()
        .args(["validate", "--json", url.as_str()])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0));
    let result = stdout_json(&output);
    assert_eq!(result["valid"], true);
    assert_eq!(result["name"], "Test");
    assert_eq!(result["nodes"], 3);
}

#[test]
fn validate_refuses_damaged_and_missing_pipelines() {
    let folder = TempDir::new().unwrap();
    let path = folder.path().join("damaged.json");
    fs::write(&path, "{ not json").unwrap();
    let output = hexlode().arg("validate").arg(&path).output().unwrap();
    assert_eq!(output.status.code(), Some(3));
    assert_eq!(
        String::from_utf8(output.stderr).unwrap(),
        "hexlode: This is not a pipeline file.\n"
    );

    let output = hexlode()
        .args(["validate", "--json"])
        .arg(&path)
        .output()
        .unwrap();
    let result = stdout_json(&output);
    assert_eq!(result["error"]["code"], "not_pipeline_file");
    assert_eq!(result["exitCode"], 3);

    let output = hexlode()
        .args(["validate", "no-such.json"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(4));
}

#[test]
fn run_converts_and_delivers_into_the_folder() {
    let folder = TempDir::new().unwrap();
    let pipeline = convert_pipeline(folder.path());
    let out = folder.path().join("out");
    hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.jpg"))
        .arg("-o")
        .arg(&out)
        .assert()
        .code(0);
    // Only the delivered file is left: the staging folder is gone.
    assert_eq!(tree(&out), ["photo.webp"]);
    let file = inspect(&out.join("photo.webp"));
    assert_eq!(
        (file.format, file.width, file.height),
        (ItemFormat::Webp, 48, 32)
    );
}

#[test]
fn run_takes_names_like_flags_as_paths_after_a_double_dash() {
    let folder = TempDir::new().unwrap();
    let pipeline = convert_pipeline(folder.path());
    fs::copy(fixture("photo.jpg"), folder.path().join("--overwrite.jpg")).unwrap();
    let out = folder.path().join("out");
    hexlode()
        .current_dir(folder.path())
        .arg("run")
        .arg("-o")
        .arg(&out)
        .arg("--")
        .arg(&pipeline)
        .arg("--overwrite.jpg")
        .assert()
        .code(0);
    let delivered = tree(&out);
    assert_eq!(delivered.len(), 1);
    assert!(delivered[0].ends_with("overwrite.webp"), "{delivered:?}");
}

#[test]
fn run_reads_folders_by_pattern_and_keeps_their_paths() {
    let folder = TempDir::new().unwrap();
    let photos = folder.path().join("in/photos");
    fs::create_dir_all(photos.join("nested")).unwrap();
    fs::copy(fixture("photo.png"), photos.join("a.png")).unwrap();
    fs::copy(fixture("photo.jpg"), photos.join("b.jpg")).unwrap();
    fs::copy(fixture("alpha.png"), photos.join("nested/c.PNG")).unwrap();
    fs::copy(fixture("photo.png"), photos.join(".hidden.png")).unwrap();
    fs::write(photos.join("notes.txt"), "not an image").unwrap();
    let pipeline = copy_pipeline(folder.path());
    let out = folder.path().join("out");
    hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(&photos)
        .args(["--glob", "*.png", "-q", "-o"])
        .arg(&out)
        .assert()
        .code(0);
    assert_eq!(tree(&out), ["photos/a.png", "photos/nested/c.PNG"]);
    // Unchanged items are delivered byte for byte.
    assert_eq!(
        fs::read(out.join("photos/a.png")).unwrap(),
        fs::read(fixture("photo.png")).unwrap()
    );
    let alpha = inspect(&out.join("photos/nested/c.PNG"));
    assert_eq!(alpha.pixels.pixel(4, 4).unwrap()[3], 0);
}

#[test]
fn run_never_replaces_files_unless_asked() {
    let folder = TempDir::new().unwrap();
    let pipeline = copy_pipeline(folder.path());
    let out = folder.path().join("out");
    fs::create_dir_all(&out).unwrap();
    fs::write(out.join("photo.png"), b"keep me").unwrap();

    let output = hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("-o")
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(5));
    assert!(
        String::from_utf8(output.stderr)
            .unwrap()
            .contains("refused: photo.png")
    );
    assert_eq!(fs::read(out.join("photo.png")).unwrap(), b"keep me");
    assert_eq!(tree(&out), ["photo.png"]);

    hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("--overwrite")
        .arg("-o")
        .arg(&out)
        .assert()
        .code(0);
    assert_eq!(
        fs::read(out.join("photo.png")).unwrap(),
        fs::read(fixture("photo.png")).unwrap()
    );
}

#[test]
fn run_refuses_unknown_node_types_before_writing() {
    let folder = TempDir::new().unwrap();
    let pipeline = write_pipeline(
        folder.path(),
        &json!([
            node("files", "files", json!({})),
            node("glow", "sparkle", json!({})),
            node("output", "output", json!({})),
        ]),
        &json!([link("a", "files", "glow"), link("b", "glow", "output")]),
    );
    let out = folder.path().join("out");
    let output = hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("-o")
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(3));
    let message = String::from_utf8(output.stderr).unwrap();
    assert!(message.contains("sparkle"), "{message}");
    assert!(!out.exists());
}

#[test]
fn run_refuses_inputs_that_are_not_images_and_reports_json() {
    let folder = TempDir::new().unwrap();
    let pipeline = copy_pipeline(folder.path());
    let notes = folder.path().join("notes.txt");
    fs::write(&notes, "not an image").unwrap();
    let out = folder.path().join("out");
    let output = hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.jpg"))
        .arg(&notes)
        .args(["--json", "-q", "-o"])
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(4));
    let summary = stdout_json(&output);
    assert_eq!(summary["exitCode"], 4);
    assert_eq!(summary["inputs"], 1);
    assert_eq!(summary["refusedInputs"][0]["name"], "notes.txt");
    assert_eq!(summary["report"]["status"], "complete");
    assert_eq!(
        summary["report"]["deliveries"][0]["files"][0]["name"],
        "photo.jpg"
    );
    assert_eq!(tree(&out), ["photo.jpg"]);

    // Nothing to run at all is an input failure before the output folder is made.
    let empty = folder.path().join("empty");
    let output = hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(&notes)
        .arg("-o")
        .arg(&empty)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(4));
    assert!(!empty.exists());
}

#[test]
fn lossless_avif_is_refused_before_any_file_is_touched() {
    let folder = TempDir::new().unwrap();
    let pipeline = write_pipeline(
        folder.path(),
        &json!([
            node("files", "files", json!({})),
            node(
                "avif",
                "convert",
                json!({ "format": "avif", "avif": { "lossless": true } })
            ),
            node("output", "output", json!({})),
        ]),
        &json!([link("a", "files", "avif"), link("b", "avif", "output")]),
    );
    let out = folder.path().join("out");
    hexlode().arg("validate").arg(&pipeline).assert().code(0);
    let checked = hexlode()
        .args(["validate", "--native"])
        .arg(&pipeline)
        .output()
        .unwrap();
    let ran = hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("-o")
        .arg(&out)
        .output()
        .unwrap();
    for output in [checked, ran] {
        assert_eq!(output.status.code(), Some(3));
        let message = String::from_utf8(output.stderr).unwrap();
        assert!(message.contains("Convert (avif)"), "{message}");
        assert!(message.contains("Turn Lossless off"), "{message}");
    }
    assert!(!out.exists());
}

#[test]
fn run_reports_failed_items_and_delivers_the_rest() {
    let folder = TempDir::new().unwrap();
    // The fixture has a good header and image data that does not decode, so converting it fails.
    let pipeline = write_pipeline(
        folder.path(),
        &json!([
            node("files", "files", json!({})),
            node("webp", "convert", json!({ "format": "webp" })),
            node("converted", "output", json!({})),
            node("originals", "output", json!({})),
        ]),
        &json!([
            link("a", "files", "webp"),
            link("b", "webp", "converted"),
            link("c", "files", "originals"),
        ]),
    );
    let out = folder.path().join("out");
    let output = hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("broken.png"))
        .args(["--json", "-o"])
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let summary = stdout_json(&output);
    let failures = summary["report"]["failures"].as_array().unwrap();
    assert_eq!(failures.len(), 1);
    assert_eq!(failures[0]["nodeId"], "webp");
    assert_eq!(failures[0]["name"], "broken.png");
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(stderr.contains("failed: broken.png at Convert (webp)"));
    // Several Output nodes deliver into their own folders.
    assert_eq!(tree(&out), ["originals/broken.png"]);
}

#[test]
fn several_output_nodes_get_their_own_folders() {
    let folder = TempDir::new().unwrap();
    let pipeline = write_pipeline(
        folder.path(),
        &json!([
            node("files", "files", json!({})),
            node("full", "output", json!({})),
            node("resize", "resize", json!({ "mode": "width", "width": 24 })),
            node("small", "output", json!({})),
        ]),
        &json!([
            link("a", "files", "full"),
            link("b", "files", "resize"),
            link("c", "resize", "small"),
        ]),
    );
    let out = folder.path().join("out");
    hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("-o")
        .arg(&out)
        .assert()
        .code(0);
    assert_eq!(tree(&out), ["full/photo.png", "small/photo.png"]);
    let full = inspect(&out.join("full/photo.png"));
    let small = inspect(&out.join("small/photo.png"));
    assert_eq!((full.width, full.height), (48, 32));
    assert_eq!(
        (small.format, small.width, small.height),
        (ItemFormat::Png, 24, 16)
    );
}

#[test]
fn renamed_files_cannot_leave_the_output_folder() {
    let folder = TempDir::new().unwrap();
    let pipeline = write_pipeline(
        folder.path(),
        &json!([
            node("files", "files", json!({})),
            node(
                "rename",
                "rename",
                json!({ "template": "../../{name}-escaped" })
            ),
            node("output", "output", json!({})),
        ]),
        &json!([link("a", "files", "rename"), link("b", "rename", "output")]),
    );
    let out = folder.path().join("nested/out");
    hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .args(["-q", "-o"])
        .arg(&out)
        .assert()
        .code(0);
    let everything = tree(folder.path());
    let outside: Vec<&String> = everything
        .iter()
        .filter(|path| !path.starts_with("nested/out/") && *path != "pipeline.json")
        .collect();
    assert!(outside.is_empty(), "{outside:?}");
    assert_eq!(tree(&out).len(), 1);
}

#[test]
fn events_are_json_lines_on_stderr() {
    let folder = TempDir::new().unwrap();
    let pipeline = copy_pipeline(folder.path());
    let output = hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("--events")
        .arg("-o")
        .arg(folder.path().join("out"))
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0));
    let stderr = String::from_utf8(output.stderr).unwrap();
    let types: Vec<String> = stderr
        .lines()
        .filter(|line| line.starts_with('{'))
        .map(|line| {
            let event: Value = serde_json::from_str(line).unwrap();
            event["type"].as_str().unwrap().to_owned()
        })
        .collect();
    assert_eq!(types.first().map(String::as_str), Some("run-started"));
    assert_eq!(types.last().map(String::as_str), Some("run-finished"));
    assert!(types.iter().any(|kind| kind == "delivery-ready"));
}

#[test]
fn an_output_path_that_is_a_file_is_an_output_failure() {
    let folder = TempDir::new().unwrap();
    let pipeline = copy_pipeline(folder.path());
    let taken = folder.path().join("taken");
    fs::write(&taken, b"x").unwrap();
    let output = hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("photo.png"))
        .arg("-o")
        .arg(&taken)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(5));
    assert_eq!(fs::read(&taken).unwrap(), b"x");
}

#[test]
fn bad_command_lines_exit_with_the_usage_code() {
    hexlode()
        .args(["run", "p.json", "-o", "out"])
        .assert()
        .code(2);
    hexlode().args(["frobnicate"]).assert().code(2);
    let folder = TempDir::new().unwrap();
    let pipeline = copy_pipeline(folder.path());
    hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(folder.path())
        .args(["--glob", "[", "-o"])
        .arg(folder.path().join("out"))
        .assert()
        .code(2);
}

#[test]
fn run_fails_a_damaged_avif_and_delivers_the_other_images() {
    let folder = TempDir::new().unwrap();
    let pipeline = convert_pipeline(folder.path());
    // One bit of the frame data: the decoder used to abort the whole run on it.
    let mut bytes = fs::read(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../hexlode-codecs/tests/fixtures/tiny.avif"),
    )
    .unwrap();
    bytes[280] ^= 0x01;
    let damaged = folder.path().join("damaged.avif");
    fs::write(&damaged, bytes).unwrap();
    let out = folder.path().join("out");
    hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(&damaged)
        .arg(fixture("photo.jpg"))
        .arg("-o")
        .arg(&out)
        .assert()
        .code(1);
    assert_eq!(tree(&out), ["photo.webp"]);
}

#[test]
fn run_turns_a_rotated_jpeg_upright_and_gives_a_cmyk_jpeg_its_colours() {
    let folder = TempDir::new().unwrap();
    let pipeline = write_pipeline(
        folder.path(),
        &json!([
            node("files", "files", json!({})),
            node("rotate", "rotate", json!({ "auto": true })),
            node("convert", "convert", json!({ "format": "png" })),
            node("output", "output", json!({})),
        ]),
        &json!([
            link("a", "files", "rotate"),
            link("b", "rotate", "convert"),
            link("c", "convert", "output")
        ]),
    );
    let out = folder.path().join("out");
    hexlode()
        .arg("run")
        .arg(&pipeline)
        .arg(fixture("oriented.jpg"))
        .arg(fixture("cmyk.jpg"))
        .arg("-o")
        .arg(&out)
        .assert()
        .code(0);

    let near = |file: &InspectedFile, x: u32, y: u32, expected: [u8; 3], tolerance: u8| {
        let pixel = file.pixels.pixel(x, y).unwrap();
        assert!(
            pixel
                .iter()
                .zip(expected)
                .all(|(actual, expected)| actual.abs_diff(expected) <= tolerance),
            "({x}, {y}) is {pixel:?}, not {expected:?}"
        );
    };
    // Stored 48 × 32 with orientation 6, so upright it is tall, red above blue.
    let turned = inspect(&out.join("oriented.png"));
    assert_eq!(
        (turned.width, turned.height, turned.orientation),
        (32, 48, 1)
    );
    near(&turned, 16, 12, [255, 0, 0], 48);
    near(&turned, 16, 36, [0, 0, 255], 48);

    let cmyk = inspect(&out.join("cmyk.png"));
    assert_eq!((cmyk.width, cmyk.height), (60, 44));
    near(&cmyk, 12, 10, [0, 255, 255], 6);
    near(&cmyk, 48, 10, [255, 0, 255], 6);
    near(&cmyk, 12, 34, [255, 255, 0], 6);
    near(&cmyk, 48, 34, [0, 0, 128], 6);
}
