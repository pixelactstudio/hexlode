//! Runs the conformance cases in `packages/conformance/` against the native engine. The browser
//! engine runs the same cases, so both engines are held to the same outputs.
//!
//! A case runs when every node it uses is native in `support.json`; the others are listed and
//! left to the browser runner. The support table must agree with the engine's registry.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use hexlode_engine::inspect::{InspectedFile, inspect_file};
use hexlode_engine::{
    Engine, ItemLimits, MemoryOutput, RunEvent, RunOptions, RunStatus, SourceItem,
};
use hexlode_format::{CATALOGUE, PipelineFile};
use serde::Deserialize;

#[derive(Deserialize)]
struct Support {
    version: u32,
    nodes: BTreeMap<String, NodeSupport>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NodeSupport {
    browser: bool,
    native: bool,
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Case {
    description: String,
    pipeline: String,
    inputs: Vec<Input>,
    expect: Expect,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    fixture: String,
    name: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Expect {
    status: String,
    outputs: Vec<ExpectedOutput>,
    #[serde(default)]
    failures: Vec<ExpectedFailure>,
    #[serde(default)]
    warnings: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExpectedOutput {
    node: String,
    path: String,
    format: String,
    /// Required for images; not checked for data and documents.
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    metadata: ExpectedMetadata,
    #[serde(default)]
    pixels: Vec<ExpectedPixel>,
    #[serde(default)]
    encoding: ExpectedEncoding,
    /// The most bytes the file may have.
    #[serde(default, rename = "maxBytes")]
    max_bytes: Option<u64>,
    /// PDF: the number of pages.
    #[serde(default)]
    pages: Option<usize>,
    /// ICO: each entry's width and height, in order, 256 written as 256.
    #[serde(default)]
    entries: Option<Vec<[u32; 2]>>,
    /// JSON: values the file must hold; objects match when every listed key matches.
    #[serde(default)]
    json: Option<serde_json::Value>,
    /// Text: strings the file must contain.
    #[serde(default)]
    contains: Vec<String>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ExpectedMetadata {
    exif: Option<bool>,
    xmp: Option<bool>,
    icc: Option<bool>,
    orientation: Option<u16>,
    gps: Option<bool>,
    copyright: Option<String>,
    artist: Option<String>,
}

/// How a JPEG or PNG was written, read from its frame header or its IHDR chunk.
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ExpectedEncoding {
    progressive: Option<bool>,
    chroma: Option<String>,
    interlaced: Option<bool>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ExpectedPixel {
    x: u32,
    y: u32,
    rgba: [u8; 4],
    #[serde(default)]
    tolerance: u8,
}

#[derive(Deserialize, PartialEq, Eq, PartialOrd, Ord, Debug, Clone)]
#[serde(deny_unknown_fields)]
struct ExpectedFailure {
    node: String,
    code: String,
}

fn conformance_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/conformance")
}

fn read_support() -> Support {
    let text = fs::read_to_string(conformance_dir().join("support.json")).unwrap();
    let support: Support = serde_json::from_str(&text).unwrap();
    assert_eq!(support.version, 1, "support.json has an unknown version");
    support
}

fn case_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = fs::read_dir(conformance_dir().join("cases"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.join("case.json").is_file())
        .collect();
    dirs.sort();
    dirs
}

#[test]
fn the_support_table_matches_the_engine() {
    let support = read_support();
    let engine = Engine::builtin();
    let catalogued: Vec<&str> = CATALOGUE.iter().map(|info| info.node_type).collect();
    for node_type in &catalogued {
        let entry = support
            .nodes
            .get(*node_type)
            .unwrap_or_else(|| panic!("support.json does not list `{node_type}`"));
        assert!(entry.browser, "`{node_type}` must run in the browser");
        assert_eq!(
            entry.native,
            engine.registry().implements(node_type),
            "support.json says `{node_type}` native is {}, the registry disagrees",
            entry.native
        );
        if !entry.native {
            assert!(
                entry
                    .reason
                    .as_deref()
                    .is_some_and(|reason| !reason.is_empty()),
                "`{node_type}` needs a reason for not being native"
            );
        }
    }
    for node_type in support.nodes.keys() {
        assert!(
            catalogued.contains(&node_type.as_str()),
            "support.json lists `{node_type}`, which is not in the catalogue"
        );
    }
}

/// Checks one delivered file against its expectation, adding a line per mismatch.
fn check_output(expected: &ExpectedOutput, file: &InspectedFile, problems: &mut Vec<String>) {
    let mut fail = |problem: String| problems.push(format!("{}: {problem}", expected.path));
    if file.format.as_str() != expected.format {
        fail(format!(
            "format {} instead of {}",
            file.format, expected.format
        ));
    }
    match (expected.width, expected.height) {
        (Some(width), Some(height)) if (file.width, file.height) != (width, height) => {
            fail(format!(
                "size {}x{} instead of {width}x{height}",
                file.width, file.height
            ));
        }
        (Some(_), Some(_)) => {}
        _ => fail("an image needs an expected width and height".to_owned()),
    }
    if !expected.contains.is_empty() {
        fail("only data files can be checked for text".to_owned());
    }
    let metadata = &expected.metadata;
    let present = [
        ("exif", metadata.exif, file.metadata.exif.is_some()),
        ("xmp", metadata.xmp, file.metadata.xmp.is_some()),
        ("icc", metadata.icc, file.metadata.icc.is_some()),
        ("gps", metadata.gps, file.has_gps()),
    ];
    for (name, wanted, actual) in present {
        if wanted.is_some_and(|wanted| wanted != actual) {
            fail(format!("{name} is {actual}"));
        }
    }
    if let Some(orientation) = metadata.orientation
        && file.exif_orientation() != orientation
    {
        fail(format!(
            "orientation {} instead of {orientation}",
            file.exif_orientation()
        ));
    }
    if metadata.copyright.is_some() && file.copyright() != metadata.copyright {
        fail(format!("copyright {:?}", file.copyright()));
    }
    if metadata.artist.is_some() && file.artist() != metadata.artist {
        fail(format!("artist {:?}", file.artist()));
    }
    let upright = file.upright();
    for pixel in &expected.pixels {
        match upright.pixel(pixel.x, pixel.y) {
            None => fail(format!(
                "pixel {},{} is outside the image",
                pixel.x, pixel.y
            )),
            Some(actual) => {
                let off = actual
                    .iter()
                    .zip(pixel.rgba)
                    .any(|(actual, wanted)| actual.abs_diff(wanted) > pixel.tolerance);
                if off {
                    fail(format!(
                        "pixel {},{} is {actual:?}, expected {:?} within {}",
                        pixel.x, pixel.y, pixel.rgba, pixel.tolerance
                    ));
                }
            }
        }
    }
}

/// A JPEG's frame header marker and the sampling factors of its first component.
fn jpeg_frame(bytes: &[u8]) -> Option<(u8, u8)> {
    let mut at = 2;
    loop {
        let marker = *bytes.get(at + 1)?;
        // A baseline, extended or progressive frame header.
        if matches!(marker, 0xc0..=0xc2) {
            return Some((marker, *bytes.get(at + 11)?));
        }
        let length = u16::from_be_bytes([*bytes.get(at + 2)?, *bytes.get(at + 3)?]);
        at += 2 + usize::from(length);
    }
}

/// Checks the facts about how a file was written that its expectation lists.
fn check_encoding(expected: &ExpectedOutput, bytes: &[u8], problems: &mut Vec<String>) {
    let mut fail = |problem: String| problems.push(format!("{}: {problem}", expected.path));
    let encoding = &expected.encoding;
    let frame = jpeg_frame(bytes).filter(|_| bytes.starts_with(&[0xff, 0xd8]));
    let progressive = frame.map(|(marker, _)| marker == 0xc2);
    let chroma = frame.and_then(|(_, sampling)| match sampling {
        0x22 => Some("420"),
        0x11 => Some("444"),
        _ => None,
    });
    // A PNG's interlace method is the last byte of its IHDR chunk.
    let interlaced = bytes
        .get(28)
        .filter(|_| bytes.starts_with(b"\x89PNG"))
        .map(|&method| method == 1);
    if encoding.progressive.is_some() && encoding.progressive != progressive {
        fail(format!("progressive is {progressive:?}"));
    }
    if encoding.chroma.is_some() && encoding.chroma.as_deref() != chroma {
        fail(format!("chroma is {chroma:?}"));
    }
    if encoding.interlaced.is_some() && encoding.interlaced != interlaced {
        fail(format!("interlaced is {interlaced:?}"));
    }
}

/// Formats checked from their bytes instead of decoded as images.
const DATA_AND_DOCUMENTS: [&str; 4] = ["pdf", "ico", "json", "text"];

/// Whether `actual` holds everything in `expected`: objects by their listed keys, arrays item by
/// item and of the same length, anything else by equality.
fn json_matches(expected: &serde_json::Value, actual: &serde_json::Value) -> bool {
    use serde_json::Value;
    match (expected, actual) {
        (Value::Object(wanted), Value::Object(found)) => wanted.iter().all(|(key, value)| {
            found
                .get(key)
                .is_some_and(|found| json_matches(value, found))
        }),
        (Value::Array(wanted), Value::Array(found)) => {
            wanted.len() == found.len()
                && wanted
                    .iter()
                    .zip(found)
                    .all(|(wanted, found)| json_matches(wanted, found))
        }
        _ => expected == actual,
    }
}

/// The page objects of a PDF: dictionaries of `/Type /Page`, not `/Type /Pages`.
fn pdf_pages(bytes: &[u8]) -> usize {
    let needle = b"/Type /Page ";
    bytes
        .windows(needle.len())
        .filter(|window| window == needle)
        .count()
}

/// The width and height of each entry in an ICO directory, or `None` when it is not one.
fn ico_entries(bytes: &[u8]) -> Option<Vec<[u32; 2]>> {
    let word = |at: usize| Some(u16::from_le_bytes([*bytes.get(at)?, *bytes.get(at + 1)?]));
    if word(0)? != 0 || word(2)? != 1 {
        return None;
    }
    let count = usize::from(word(4)?);
    let side = |value: u8| if value == 0 { 256 } else { u32::from(value) };
    (0..count)
        .map(|index| {
            let at = 6 + index * 16;
            Some([side(*bytes.get(at)?), side(*bytes.get(at + 1)?)])
        })
        .collect()
}

/// Checks a delivered data or document file against its expectation.
fn check_file(expected: &ExpectedOutput, bytes: &[u8], problems: &mut Vec<String>) {
    let mut fail = |problem: String| problems.push(format!("{}: {problem}", expected.path));
    if expected.width.is_some() || expected.height.is_some() || !expected.pixels.is_empty() {
        fail("width, height and pixels are for images".to_owned());
    }
    if !expected.contains.is_empty() && !matches!(expected.format.as_str(), "json" | "text") {
        fail("only JSON and text files can be checked for text".to_owned());
    }
    match expected.format.as_str() {
        "pdf" => {
            if !bytes.starts_with(b"%PDF-") || !bytes.trim_ascii_end().ends_with(b"%%EOF") {
                fail("not a PDF file".to_owned());
            }
            let pages = pdf_pages(bytes);
            if expected.pages.is_some_and(|wanted| wanted != pages) {
                fail(format!("{pages} pages"));
            }
        }
        "ico" => match ico_entries(bytes) {
            None => fail("not an ICO file".to_owned()),
            Some(entries) => {
                if expected
                    .entries
                    .as_ref()
                    .is_some_and(|wanted| *wanted != entries)
                {
                    fail(format!("entries {entries:?}"));
                }
            }
        },
        "json" | "text" => {
            let Ok(text) = std::str::from_utf8(bytes) else {
                fail("not UTF-8 text".to_owned());
                return;
            };
            if expected.format == "json" {
                match serde_json::from_str::<serde_json::Value>(text) {
                    Err(error) => fail(format!("not JSON: {error}")),
                    Ok(value) => {
                        if expected
                            .json
                            .as_ref()
                            .is_some_and(|wanted| !json_matches(wanted, &value))
                        {
                            fail(format!("JSON {value}"));
                        }
                    }
                }
            }
            for wanted in &expected.contains {
                if !text.contains(wanted.as_str()) {
                    fail(format!("does not contain {wanted:?}"));
                }
            }
        }
        other => fail(format!("{other} is not a data or document format")),
    }
}
/// Runs one case, returning what went wrong.
fn run_case(dir: &Path, case: &Case) -> Vec<String> {
    let mut problems = Vec::new();
    let text = fs::read_to_string(dir.join(&case.pipeline)).unwrap();
    let pipeline = PipelineFile::import(&text)
        .unwrap_or_else(|error| panic!("{}: the pipeline does not import: {error}", dir.display()));
    let limits = ItemLimits::default();
    let fixtures = conformance_dir().join("fixtures");
    let sources: Vec<SourceItem> = case
        .inputs
        .iter()
        .map(|input| {
            SourceItem::from_path(&fixtures.join(&input.fixture), &input.name, &limits)
                .unwrap_or_else(|error| panic!("fixture {}: {error}", input.fixture))
        })
        .collect();
    let output = MemoryOutput::new();
    let options = RunOptions {
        jobs: 2,
        ..RunOptions::default()
    };
    let ignore = |_: &RunEvent| {};
    let report = Engine::builtin()
        .run(&pipeline, &sources, &output, &options, &ignore)
        .unwrap();

    let status = match report.status {
        RunStatus::Complete => "complete",
        RunStatus::Cancelled => "cancelled",
        RunStatus::TimedOut => "timed-out",
        RunStatus::Failed => "failed",
    };
    if status != case.expect.status {
        problems.push(format!("status {status} instead of {}", case.expect.status));
    }

    let mut failures: Vec<ExpectedFailure> = report
        .failures
        .iter()
        .map(|failure| ExpectedFailure {
            node: failure.node_id.clone(),
            code: failure.code.clone(),
        })
        .collect();
    failures.sort();
    let mut expected_failures = case.expect.failures.clone();
    expected_failures.sort();
    if failures != expected_failures {
        problems.push(format!(
            "failures {failures:?} instead of {expected_failures:?}"
        ));
    }
    for code in &case.expect.warnings {
        if !report.warnings.iter().any(|warning| &warning.code == code) {
            problems.push(format!("no `{code}` warning"));
        }
    }

    let mut delivered: Vec<(String, String, Vec<u8>)> = Vec::new();
    for delivery in &report.deliveries {
        for (name, bytes) in output.files(&delivery.node_id) {
            delivered.push((delivery.node_id.clone(), name, bytes));
        }
    }
    let mut delivered_paths: Vec<(String, String)> = delivered
        .iter()
        .map(|(node, name, _)| (node.clone(), name.clone()))
        .collect();
    delivered_paths.sort();
    let mut expected_paths: Vec<(String, String)> = case
        .expect
        .outputs
        .iter()
        .map(|output| (output.node.clone(), output.path.clone()))
        .collect();
    expected_paths.sort();
    if delivered_paths != expected_paths {
        problems.push(format!(
            "delivered {delivered_paths:?} instead of {expected_paths:?}"
        ));
    }
    for expected in &case.expect.outputs {
        let found = delivered
            .iter()
            .find(|(node, name, _)| *node == expected.node && *name == expected.path);
        let Some((_, _, bytes)) = found else {
            continue;
        };
        if let Some(max) = expected.max_bytes
            && bytes.len() as u64 > max
        {
            problems.push(format!(
                "{}: {} bytes, more than {max}",
                expected.path,
                bytes.len()
            ));
        }
        if DATA_AND_DOCUMENTS.contains(&expected.format.as_str()) {
            check_file(expected, bytes, &mut problems);
            continue;
        }
        check_encoding(expected, bytes, &mut problems);
        match inspect_file(bytes, &limits) {
            Ok(file) => check_output(expected, &file, &mut problems),
            Err(error) => problems.push(format!("{}: does not decode: {error}", expected.path)),
        }
    }
    problems
}

#[test]
fn conformance_cases_pass() {
    let support = read_support();
    let dirs = case_dirs();
    assert!(!dirs.is_empty(), "no conformance cases found");
    let mut report = Vec::new();
    let mut ran = 0;
    for dir in &dirs {
        let text = fs::read_to_string(dir.join("case.json")).unwrap();
        let case: Case = serde_json::from_str(&text)
            .unwrap_or_else(|error| panic!("{}: case.json is not valid: {error}", dir.display()));
        assert!(
            !case.description.is_empty(),
            "{} needs a description",
            dir.display()
        );
        let pipeline = PipelineFile::import(&fs::read_to_string(dir.join(&case.pipeline)).unwrap())
            .unwrap_or_else(|error| {
                panic!("{}: the pipeline does not import: {error}", dir.display())
            });
        let browser_only: Vec<&str> = pipeline
            .settings
            .iter()
            .map(hexlode_format::NodeSettings::node_type)
            .filter(|node_type| {
                !support
                    .nodes
                    .get(*node_type)
                    .is_some_and(|entry| entry.native)
            })
            .collect();
        if !browser_only.is_empty() {
            eprintln!(
                "skipped {}: {} not native",
                dir.display(),
                browser_only.join(", ")
            );
            continue;
        }
        ran += 1;
        for problem in run_case(dir, &case) {
            report.push(format!(
                "{}: {problem}",
                dir.file_name().unwrap_or_default().to_string_lossy()
            ));
        }
    }
    assert!(ran > 0, "no conformance case ran natively");
    assert!(
        report.is_empty(),
        "conformance failures:\n{}",
        report.join("\n")
    );
}
