//! Checks on everything that crosses from JavaScript: the options, the files and the pipeline's
//! size. The limits here are ceilings; the API passes lower ones of its own through the options
//! and its own checks.

use std::time::Duration;

use hexlode_engine::limits::{MAX_DECODE_BYTES, MAX_INPUT_BYTES};
use hexlode_format::constants::MAX_PIPELINE_FILE_BYTES;

/// Stable codes a refusal starts with. The API matches on these, never on messages.
pub mod codes {
    /// An option is missing, not a whole number, or out of range.
    pub const INVALID_OPTIONS: &str = "invalid_options";
    /// The pipeline file cannot be read or fails its checks.
    pub const INVALID_PIPELINE: &str = "invalid_pipeline";
    /// The pipeline uses node types the native engine does not run.
    pub const UNSUPPORTED_NODES: &str = "unsupported_nodes";
    /// The run has no files.
    pub const NO_FILES: &str = "no_files";
    /// The run has more files than the binding takes.
    pub const TOO_MANY_FILES: &str = "too_many_files";
    /// One file is larger than the binding takes.
    pub const FILE_TOO_LARGE: &str = "file_too_large";
    /// The files together are larger than the binding takes.
    pub const INPUT_TOO_LARGE: &str = "input_too_large";
    /// A file's name is empty, too long, or not a safe relative path.
    pub const INVALID_FILE_NAME: &str = "invalid_file_name";
    /// A file is not an image the engine reads.
    pub const INVALID_FILE: &str = "invalid_file";
    /// An image has more pixels than the run allows.
    pub const IMAGE_TOO_LARGE: &str = "image_too_large";
    /// The delivered files together are larger than the binding hands back.
    pub const OUTPUT_TOO_LARGE: &str = "output_too_large";
    /// Something failed inside the binding or the engine.
    pub const INTERNAL: &str = "internal";
}

/// The most files one run takes.
pub const MAX_FILES: usize = 1_000;
/// The largest file, in bytes: the engine's own input limit.
pub const MAX_FILE_BYTES: u64 = MAX_INPUT_BYTES;
/// The most bytes of files one run takes.
pub const MAX_TOTAL_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// The most bytes of delivered files one run hands back.
pub const MAX_OUTPUT_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// The longest file name, in bytes, folders included.
pub const MAX_NAME_BYTES: usize = 1_024;
/// The most worker threads one run uses.
pub const MAX_JOBS: u64 = 64;
/// The smallest memory budget of a run, in bytes.
pub const MIN_MEMORY_BYTES: u64 = 16 * 1024 * 1024;
/// The largest memory budget of a run, in bytes.
pub const MAX_MEMORY_BYTES: u64 = 64 * 1024 * 1024 * 1024;
/// The longest run, in milliseconds.
pub const MAX_TIMEOUT_MS: u64 = 30 * 60 * 1000;
/// The most pixels of one image: the engine's own decode limit, at four bytes a pixel.
pub const MAX_PIXELS: u64 = MAX_DECODE_BYTES / 4;

/// Why the binding refused a run. Its message in JavaScript is `<code>: <message>`.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{code}: {message}")]
pub struct BoundaryError {
    /// One of [`codes`].
    pub code: &'static str,
    /// What is wrong, in words for people. It never carries file contents or paths on the server.
    pub message: String,
}

impl BoundaryError {
    /// A refusal with a code and a message.
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

/// The options as JavaScript sends them: numbers, which may be fractions, negative or not finite.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RawOptions {
    /// Worker threads.
    pub jobs: f64,
    /// The run's memory budget, in bytes.
    pub memory_bytes: f64,
    /// The run's time limit, in milliseconds.
    pub timeout_ms: f64,
    /// The most pixels of one image.
    pub max_pixels: f64,
}

/// The options once checked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CheckedOptions {
    /// Worker threads, at least one.
    pub jobs: usize,
    /// The run's memory budget, in bytes.
    pub memory_bytes: u64,
    /// The run's time limit.
    pub timeout: Duration,
    /// The most pixels of one image.
    pub max_pixels: u64,
}

/// A file as the binding keeps it: its name and a copy of its bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InputFile {
    /// Its relative path, such as `trip/beach.jpg`.
    pub name: String,
    /// Its bytes.
    pub bytes: Vec<u8>,
}

fn whole_number(name: &str, value: f64, min: u64, max: u64) -> Result<u64, BoundaryError> {
    if !value.is_finite() || value < min as f64 || value > max as f64 || value.fract() > 0.0 {
        return Err(BoundaryError::new(
            codes::INVALID_OPTIONS,
            format!("{name} must be a whole number from {min} to {max}."),
        ));
    }
    Ok(value as u64)
}

/// Checks the options: each must be a whole number within the binding's ceilings.
pub fn check_options(raw: &RawOptions) -> Result<CheckedOptions, BoundaryError> {
    let jobs = whole_number("jobs", raw.jobs, 1, MAX_JOBS)?;
    let memory_bytes = whole_number(
        "memoryBytes",
        raw.memory_bytes,
        MIN_MEMORY_BYTES,
        MAX_MEMORY_BYTES,
    )?;
    let timeout_ms = whole_number("timeoutMs", raw.timeout_ms, 1, MAX_TIMEOUT_MS)?;
    let max_pixels = whole_number("maxPixels", raw.max_pixels, 1, MAX_PIXELS)?;
    Ok(CheckedOptions {
        jobs: jobs as usize,
        memory_bytes,
        timeout: Duration::from_millis(timeout_ms),
        max_pixels,
    })
}

/// Whether a file name is a safe relative path: not empty, at most [`MAX_NAME_BYTES`], no control
/// characters or backslashes, not absolute, and no empty, `.` or `..` folder.
pub fn is_safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME_BYTES
        && !name
            .chars()
            .any(|character| character.is_control() || character == '\\')
        && name
            .split('/')
            .all(|segment| !segment.is_empty() && segment != "." && segment != "..")
}

/// Checks the files before their bytes are copied: their count, each name and size, and their
/// total size. Takes each file's name and length.
pub fn check_files<'a>(
    files: impl ExactSizeIterator<Item = (&'a str, usize)>,
) -> Result<(), BoundaryError> {
    let count = files.len();
    if count == 0 {
        return Err(BoundaryError::new(
            codes::NO_FILES,
            "Send at least one file.",
        ));
    }
    if count > MAX_FILES {
        return Err(BoundaryError::new(
            codes::TOO_MANY_FILES,
            format!("A run takes at most {MAX_FILES} files; this one has {count}."),
        ));
    }
    let mut total: u64 = 0;
    for (index, (name, length)) in files.enumerate() {
        if !is_safe_name(name) {
            return Err(BoundaryError::new(
                codes::INVALID_FILE_NAME,
                format!(
                    "File {index} needs a relative name of at most {MAX_NAME_BYTES} bytes, without `..`, backslashes or control characters."
                ),
            ));
        }
        let length = length as u64;
        if length > MAX_FILE_BYTES {
            return Err(BoundaryError::new(
                codes::FILE_TOO_LARGE,
                format!("File {index} is larger than {MAX_FILE_BYTES} bytes."),
            ));
        }
        total = total.saturating_add(length);
    }
    if total > MAX_TOTAL_BYTES {
        return Err(BoundaryError::new(
            codes::INPUT_TOO_LARGE,
            format!("The files of a run add up to at most {MAX_TOTAL_BYTES} bytes."),
        ));
    }
    Ok(())
}

/// Checks the pipeline file's size before it is parsed.
pub fn check_pipeline_size(length: usize) -> Result<(), BoundaryError> {
    if length > MAX_PIPELINE_FILE_BYTES {
        return Err(BoundaryError::new(
            codes::INVALID_PIPELINE,
            format!("A pipeline file is at most {MAX_PIPELINE_FILE_BYTES} bytes."),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options() -> RawOptions {
        RawOptions {
            jobs: 2.0,
            memory_bytes: 512.0 * 1024.0 * 1024.0,
            timeout_ms: 60_000.0,
            max_pixels: 50_000_000.0,
        }
    }

    #[test]
    fn whole_numbers_in_range_are_taken() {
        let checked = check_options(&options()).unwrap();
        assert_eq!(
            checked,
            CheckedOptions {
                jobs: 2,
                memory_bytes: 512 * 1024 * 1024,
                timeout: Duration::from_secs(60),
                max_pixels: 50_000_000,
            }
        );
    }

    #[test]
    fn fractions_negatives_and_non_finite_numbers_are_refused() {
        let cases = [
            RawOptions {
                jobs: 1.5,
                ..options()
            },
            RawOptions {
                jobs: 0.0,
                ..options()
            },
            RawOptions {
                jobs: -1.0,
                ..options()
            },
            RawOptions {
                jobs: f64::NAN,
                ..options()
            },
            RawOptions {
                jobs: (MAX_JOBS + 1) as f64,
                ..options()
            },
            RawOptions {
                memory_bytes: f64::INFINITY,
                ..options()
            },
            RawOptions {
                memory_bytes: 1024.0,
                ..options()
            },
            RawOptions {
                timeout_ms: 0.0,
                ..options()
            },
            RawOptions {
                timeout_ms: (MAX_TIMEOUT_MS + 1) as f64,
                ..options()
            },
            RawOptions {
                max_pixels: (MAX_PIXELS + 1) as f64,
                ..options()
            },
            RawOptions {
                max_pixels: 0.25,
                ..options()
            },
        ];
        for raw in cases {
            let error = check_options(&raw).unwrap_err();
            assert_eq!(error.code, codes::INVALID_OPTIONS, "{raw:?}");
        }
    }

    #[test]
    fn refusals_read_as_code_then_message() {
        let error = check_options(&RawOptions {
            jobs: 0.0,
            ..options()
        })
        .unwrap_err();
        assert_eq!(
            error.to_string(),
            format!("invalid_options: jobs must be a whole number from 1 to {MAX_JOBS}.")
        );
    }

    #[test]
    fn names_must_be_safe_relative_paths() {
        for name in ["a.png", "trip/beach.jpg", "a b/c d.webp", "ünïcode.png"] {
            assert!(is_safe_name(name), "{name}");
        }
        let long = "a".repeat(MAX_NAME_BYTES + 1);
        for name in [
            "",
            "/etc/passwd",
            "../a.png",
            "trip/../../a.png",
            "trip//a.png",
            "./a.png",
            "trip/",
            "a\\b.png",
            "a\0.png",
            "a\n.png",
            long.as_str(),
        ] {
            assert!(!is_safe_name(name), "{name:?}");
        }
    }

    #[test]
    fn files_are_checked_by_count_name_and_size() {
        let none: [(&str, usize); 0] = [];
        assert_eq!(
            check_files(none.into_iter()).unwrap_err().code,
            codes::NO_FILES
        );

        let many = vec![("a.png", 1); MAX_FILES + 1];
        assert_eq!(
            check_files(many.into_iter()).unwrap_err().code,
            codes::TOO_MANY_FILES
        );

        let bad_name = [("a.png", 1), ("../b.png", 1)];
        let error = check_files(bad_name.into_iter()).unwrap_err();
        assert_eq!(error.code, codes::INVALID_FILE_NAME);
        assert!(error.message.starts_with("File 1 "));

        let large = [("a.png", MAX_FILE_BYTES as usize + 1)];
        assert_eq!(
            check_files(large.into_iter()).unwrap_err().code,
            codes::FILE_TOO_LARGE
        );

        let half = (MAX_TOTAL_BYTES / 16) as usize + 1;
        let total = vec![("a.png", half); 16];
        assert!(half as u64 <= MAX_FILE_BYTES);
        assert_eq!(
            check_files(total.into_iter()).unwrap_err().code,
            codes::INPUT_TOO_LARGE
        );

        let fine = [("a.png", 10), ("trip/b.jpg", 20)];
        assert_eq!(check_files(fine.into_iter()), Ok(()));
    }

    #[test]
    fn pipeline_files_are_bounded_before_parsing() {
        assert_eq!(check_pipeline_size(MAX_PIPELINE_FILE_BYTES), Ok(()));
        assert_eq!(
            check_pipeline_size(MAX_PIPELINE_FILE_BYTES + 1)
                .unwrap_err()
                .code,
            codes::INVALID_PIPELINE
        );
    }
}
