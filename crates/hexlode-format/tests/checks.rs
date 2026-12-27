//! Holds this crate to the verdicts in `packages/conformance/checks.json`. The browser's checker
//! runs the same files, so a pipeline one engine refuses is refused by the other, with one code.

use std::fs;
use std::path::Path;

use hexlode_format::{PipelineFile, ignored_settings};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Checks {
    refused: Vec<Refused>,
    accepted: Vec<Accepted>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Refused {
    name: String,
    code: String,
    file: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Accepted {
    name: String,
    ignored: Vec<String>,
    file: Value,
}

fn checks() -> Checks {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/conformance/checks.json");
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

/// The text of a file. A file that is not JSON is written as text.
fn text(file: &Value) -> String {
    file.as_str()
        .map_or_else(|| file.to_string(), str::to_owned)
}

#[test]
fn broken_files_are_refused_with_the_shared_codes() {
    let checks = checks();
    assert!(!checks.refused.is_empty());
    for case in checks.refused {
        let error = PipelineFile::import(&text(&case.file)).expect_err(&case.name);
        assert_eq!(error.code.as_str(), case.code, "{}", case.name);
    }
}

#[test]
fn accepted_files_list_the_settings_they_ignore() {
    let checks = checks();
    assert!(!checks.accepted.is_empty());
    for case in checks.accepted {
        let pipeline = PipelineFile::import(&text(&case.file)).expect(&case.name);
        let ignored: Vec<String> = ignored_settings(&pipeline)
            .into_iter()
            .map(|setting| setting.path)
            .collect();
        assert_eq!(ignored, case.ignored, "{}", case.name);
    }
}
