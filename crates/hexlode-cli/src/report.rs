//! What commands print when they end: a summary for people on stderr, or JSON on stdout.

use std::fmt::Write as _;
use std::io::{self, Write};
use std::path::PathBuf;

use hexlode_engine::{RunReport, RunStatus};
use serde::Serialize;

use crate::exit::{Exit, Failure};

/// An input the run refused before it started, because it is not an image Hexlode takes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RefusedInput {
    /// Its item name.
    pub name: String,
    /// Where it is.
    pub path: PathBuf,
    /// A stable code, such as `unsupported_format`.
    pub code: String,
    /// Why, for people.
    pub message: String,
}

/// The JSON `hexlode run --json` prints.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunSummary {
    /// The pipeline's name.
    pub pipeline: String,
    /// How the command ended.
    pub exit: Exit,
    /// The process exit code.
    pub exit_code: u8,
    /// Inputs the run took.
    pub inputs: usize,
    /// Inputs it refused.
    pub refused_inputs: Vec<RefusedInput>,
    /// The engine's report.
    pub report: RunReport,
}

/// The exit class of a finished run. Stopping outranks output problems, which outrank refused
/// inputs, which outrank failed items.
pub fn run_exit(report: &RunReport, refused_inputs: &[RefusedInput]) -> Exit {
    let mut exit = Exit::Ok;
    if !report.failures.is_empty() {
        exit = exit.max(Exit::ItemsFailed);
    }
    if !refused_inputs.is_empty() {
        exit = exit.max(Exit::Input);
    }
    let refused_files = report
        .deliveries
        .iter()
        .any(|delivery| !delivery.refused.is_empty());
    if refused_files || report.status == RunStatus::Failed {
        exit = exit.max(Exit::Output);
    }
    if matches!(report.status, RunStatus::Cancelled | RunStatus::TimedOut) {
        exit = exit.max(Exit::Stopped);
    }
    exit
}

/// A size for people: bytes, KB, MB or GB, with one decimal above bytes.
pub fn human_bytes(bytes: u64) -> String {
    const UNITS: [&str; 3] = ["KB", "MB", "GB"];
    if bytes < 1024 {
        return format!("{bytes} B");
    }
    let mut size = bytes as f64 / 1024.0;
    let mut unit = 0;
    while size >= 1024.0 && unit + 1 < UNITS.len() {
        size /= 1024.0;
        unit += 1;
    }
    format!("{size:.1} {}", UNITS[unit])
}

/// The lines people read when a run ends.
pub fn run_lines(summary: &RunSummary) -> Vec<String> {
    let report = &summary.report;
    let mut lines: Vec<String> = summary
        .refused_inputs
        .iter()
        .map(|input| format!("refused: {}: {}", input.path.display(), input.message))
        .collect();
    let files: usize = report
        .deliveries
        .iter()
        .map(|delivery| delivery.files.len())
        .sum();
    let bytes: u64 = report
        .deliveries
        .iter()
        .map(|delivery| delivery.bytes)
        .sum();
    let status = match report.status {
        RunStatus::Complete => "Finished",
        RunStatus::Cancelled => "Cancelled",
        RunStatus::TimedOut => "Timed out",
        RunStatus::Failed => "Failed",
    };
    let mut line = format!(
        "{status}: {} items, {} delivered ({}), {} failed",
        report.sources,
        files,
        human_bytes(bytes),
        report.failures.len()
    );
    // Writing to a String cannot fail.
    if !summary.refused_inputs.is_empty() {
        let _ = write!(line, ", {} inputs refused", summary.refused_inputs.len());
    }
    let _ = write!(line, " in {:.1} s.", report.ms / 1000.0);
    lines.push(line);
    if let Some(error) = &report.error {
        lines.push(format!("The delivery failed: {error}"));
    }
    lines
}

/// Prints a value as JSON on stdout.
pub fn print_json(value: &impl Serialize) -> Result<(), Failure> {
    let text = serde_json::to_string_pretty(value)
        .map_err(|error| Failure::new(Exit::Internal, "report_failed", error.to_string()))?;
    print_stdout(&text)
}

/// Prints text and a newline on stdout.
pub fn print_stdout(text: &str) -> Result<(), Failure> {
    let mut out = io::stdout().lock();
    writeln!(out, "{text}")
        .and_then(|()| out.flush())
        .map_err(|error| Failure::new(Exit::Output, "stdout_failed", error.to_string()))
}

/// Prints lines on stderr. A closed stderr is ignored.
pub fn print_stderr(lines: &[String]) {
    let mut out = io::stderr().lock();
    for line in lines {
        let _ = writeln!(out, "{line}");
    }
}

#[derive(Serialize)]
struct FailureJson<'a> {
    error: &'a Failure,
    #[serde(rename = "exitCode")]
    exit_code: u8,
}

/// Prints a failure: as JSON on stdout for `--json`, and always on stderr.
pub fn print_failure(failure: &Failure, json: bool) {
    if json {
        let value = FailureJson {
            error: failure,
            exit_code: failure.exit.code(),
        };
        let _ = print_json(&value);
    }
    print_stderr(&[format!("hexlode: {}", failure.message)]);
}

#[cfg(test)]
mod tests {
    use hexlode_engine::output::RefusedFile;
    use hexlode_engine::{Delivery, ItemFailure};

    use super::*;

    fn report(status: RunStatus) -> RunReport {
        RunReport {
            run_id: "r".to_owned(),
            status,
            error: None,
            ms: 1500.0,
            sources: 3,
            nodes: Vec::new(),
            failures: Vec::new(),
            warnings: Vec::new(),
            deliveries: vec![Delivery {
                node_id: "output".to_owned(),
                files: Vec::new(),
                bytes: 3 * 1024 * 1024,
                folder: None,
                refused: Vec::new(),
            }],
        }
    }

    fn failure() -> ItemFailure {
        ItemFailure {
            node_id: "resize".to_owned(),
            source: Some(0),
            name: Some("a.png".to_owned()),
            code: "damaged".to_owned(),
            message: "This image is damaged.".to_owned(),
        }
    }

    fn refused_input() -> RefusedInput {
        RefusedInput {
            name: "notes.txt".to_owned(),
            path: PathBuf::from("in/notes.txt"),
            code: "unsupported_format".to_owned(),
            message: "Choose an image.".to_owned(),
        }
    }

    #[test]
    fn exits_follow_the_most_serious_problem() {
        assert_eq!(run_exit(&report(RunStatus::Complete), &[]), Exit::Ok);

        let mut failed = report(RunStatus::Complete);
        failed.failures.push(failure());
        assert_eq!(run_exit(&failed, &[]), Exit::ItemsFailed);
        assert_eq!(run_exit(&failed, &[refused_input()]), Exit::Input);

        failed.deliveries[0].refused.push(RefusedFile {
            name: "a.png".to_owned(),
            reason: "a file with this name already exists".to_owned(),
        });
        assert_eq!(run_exit(&failed, &[refused_input()]), Exit::Output);
        assert_eq!(run_exit(&report(RunStatus::Failed), &[]), Exit::Output);

        failed.status = RunStatus::TimedOut;
        assert_eq!(run_exit(&failed, &[]), Exit::Stopped);
        assert_eq!(run_exit(&report(RunStatus::Cancelled), &[]), Exit::Stopped);
    }

    #[test]
    fn sizes_read_well() {
        assert_eq!(human_bytes(0), "0 B");
        assert_eq!(human_bytes(1023), "1023 B");
        assert_eq!(human_bytes(1536), "1.5 KB");
        assert_eq!(human_bytes(3 * 1024 * 1024), "3.0 MB");
        assert_eq!(human_bytes(5 * 1024 * 1024 * 1024 * 1024), "5120.0 GB");
    }

    #[test]
    fn the_summary_counts_items_files_and_refusals() {
        let summary = RunSummary {
            pipeline: "P".to_owned(),
            exit: Exit::Input,
            exit_code: 4,
            inputs: 3,
            refused_inputs: vec![refused_input()],
            report: report(RunStatus::Complete),
        };
        assert_eq!(
            run_lines(&summary),
            [
                "refused: in/notes.txt: Choose an image.",
                "Finished: 3 items, 0 delivered (3.0 MB), 0 failed, 1 inputs refused in 1.5 s.",
            ]
        );
        let json = serde_json::to_value(&summary).unwrap();
        assert_eq!(json["exit"], "input");
        assert_eq!(json["exitCode"], 4);
        assert_eq!(json["refusedInputs"][0]["code"], "unsupported_format");
        assert_eq!(json["report"]["status"], "complete");
    }
}
