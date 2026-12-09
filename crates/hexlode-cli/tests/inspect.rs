//! Runs `hexlode inspect` on the conformance fixtures.

use std::path::PathBuf;

use assert_cmd::Command;
use serde_json::Value;

fn hexlode() -> Command {
    Command::new(env!("CARGO_BIN_EXE_hexlode"))
}

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/conformance/fixtures")
        .join(name)
}

fn inspect_json(name: &str) -> Value {
    let output = hexlode()
        .args(["inspect", "--json"])
        .arg(fixture(name))
        .output()
        .unwrap();
    assert_eq!(
        output.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn inspect_reports_format_size_and_orientation() {
    let oriented = inspect_json("oriented.jpg");
    assert_eq!(oriented["format"], "jpeg");
    assert_eq!(
        (oriented["width"].as_u64(), oriented["height"].as_u64()),
        (Some(48), Some(32))
    );
    assert_eq!(oriented["orientation"], 6);
    assert_eq!(
        (
            oriented["displayWidth"].as_u64(),
            oriented["displayHeight"].as_u64()
        ),
        (Some(32), Some(48))
    );
    assert_eq!(oriented["metadata"]["exifOrientation"], 6);
    assert!(oriented["metadata"]["exifBytes"].as_u64().unwrap() > 0);
    assert_eq!(oriented["metadata"]["gps"], false);
    let bytes = std::fs::metadata(fixture("oriented.jpg")).unwrap().len();
    assert_eq!(oriented["bytes"].as_u64(), Some(bytes));
}

#[test]
fn inspect_reports_transparency_and_location() {
    let alpha = inspect_json("alpha.png");
    assert_eq!(alpha["format"], "png");
    assert_eq!(alpha["alpha"], true);

    let plain = inspect_json("photo.png");
    assert_eq!(plain["alpha"], false);
    assert!(plain["metadata"]["exifBytes"].is_null());
    assert!(plain["metadata"]["iccBytes"].is_null());

    let location = inspect_json("location.png");
    assert_eq!(location["metadata"]["gps"], true);
}

#[test]
fn inspect_prints_lines_for_people() {
    let output = hexlode()
        .arg("inspect")
        .arg(fixture("alpha.png"))
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0));
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(text.lines().next().unwrap().contains(": png, "));
    assert!(text.contains("Transparency: yes."));
    assert!(text.contains("Metadata: "));
}

#[test]
fn inspect_fails_on_missing_files_and_non_images() {
    let folder = tempfile::tempdir().unwrap();
    let output = hexlode()
        .args(["inspect", "--json"])
        .arg(folder.path().join("missing.png"))
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(4));
    let failure: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(failure["error"]["code"], "input_missing");

    let notes = folder.path().join("notes.png");
    std::fs::write(&notes, "not an image").unwrap();
    hexlode().arg("inspect").arg(&notes).assert().code(4);
}
