//! Reads the pipeline a command names: a `.hexlode` file, or a pipeline link.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use hexlode_format::constants::MAX_PIPELINE_FILE_BYTES;
use hexlode_format::{FileError, PipelineFile, ValidPipeline, decode_link};

use crate::exit::{Exit, Failure};

/// Reads and checks a pipeline. A path that exists is read as a `.hexlode` file. Otherwise text
/// with a `#` in it is read as a pipeline link: the full URL, or the part from `#`.
pub fn read_pipeline(argument: &str) -> Result<ValidPipeline, Failure> {
    let path = Path::new(argument);
    if path.exists() {
        let text = read_text(path)?;
        return PipelineFile::import(&text).map_err(refused);
    }
    if argument.contains('#') {
        return decode_link(argument).map_err(refused);
    }
    Err(Failure::new(
        Exit::Input,
        "pipeline_missing",
        format!("There is no pipeline file at {argument}. A pipeline link must include its `#`."),
    ))
}

/// A refused pipeline, with the browser's code and message.
pub fn refused(error: FileError) -> Failure {
    let message = match &error.detail {
        Some(detail) => format!("{} ({detail})", error.message),
        None => error.message.clone(),
    };
    Failure::new(Exit::Pipeline, error.code.as_str(), message)
}

fn read_text(path: &Path) -> Result<String, Failure> {
    let unreadable = |error: std::io::Error| {
        Failure::new(
            Exit::Input,
            "pipeline_unreadable",
            format!("{} could not be read: {error}.", path.display()),
        )
    };
    let too_large = || {
        Failure::new(
            Exit::Pipeline,
            "too_large",
            format!(
                "This .hexlode file is larger than {} MB.",
                MAX_PIPELINE_FILE_BYTES / 1024 / 1024
            ),
        )
    };
    let file = File::open(path).map_err(unreadable)?;
    let metadata = file.metadata().map_err(unreadable)?;
    if !metadata.is_file() {
        return Err(Failure::new(
            Exit::Input,
            "pipeline_unreadable",
            format!("{} is not a file.", path.display()),
        ));
    }
    if metadata.len() > MAX_PIPELINE_FILE_BYTES as u64 {
        return Err(too_large());
    }
    // The file may grow while it is read, so the read is bounded too.
    let mut bytes = Vec::new();
    file.take(MAX_PIPELINE_FILE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    if bytes.len() > MAX_PIPELINE_FILE_BYTES {
        return Err(too_large());
    }
    String::from_utf8(bytes).map_err(|_| {
        Failure::new(
            Exit::Pipeline,
            "not_pipeline_file",
            "This is not a .hexlode file.",
        )
    })
}

#[cfg(test)]
mod tests {
    use std::fs;

    use hexlode_format::link_payload;

    use super::*;

    const PIPELINE: &str = r#"{
        "format": "hexlode-pipeline",
        "version": 2,
        "name": "Copy",
        "pipeline": {
            "nodes": [
                { "id": "files", "type": "files", "settings": {}, "position": { "x": 0, "y": 0 } },
                { "id": "output", "type": "output", "settings": {}, "position": { "x": 0, "y": 0 } }
            ],
            "connections": [{ "id": "c", "source": "files", "sourcePort": "out", "target": "output" }]
        }
    }"#;

    #[test]
    fn files_are_read_and_checked() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("copy.hexlode");
        fs::write(&path, PIPELINE).unwrap();
        let pipeline = read_pipeline(path.to_str().unwrap()).unwrap();
        assert_eq!(pipeline.file.name, "Copy");
        assert_eq!(pipeline.node_types(), ["files", "output"]);
    }

    #[test]
    fn links_are_unpacked() {
        let file = PipelineFile::import(PIPELINE).unwrap().file;
        let link = format!(
            "https://hexlode.app/tools/shared#{}",
            link_payload(&file).unwrap()
        );
        assert_eq!(read_pipeline(&link).unwrap().file.name, "Copy");
        let fragment = format!("#{}", link_payload(&file).unwrap());
        assert_eq!(read_pipeline(&fragment).unwrap().file.name, "Copy");
    }

    #[test]
    fn refusals_keep_the_browser_codes() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("bad.hexlode");
        fs::write(&path, "not json").unwrap();
        let failure = read_pipeline(path.to_str().unwrap()).unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Pipeline, "not_pipeline_file")
        );

        fs::write(&path, [0xff, 0xfe, 0x00]).unwrap();
        let failure = read_pipeline(path.to_str().unwrap()).unwrap_err();
        assert_eq!(failure.code, "not_pipeline_file");

        let failure = read_pipeline("#1.!!!").unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Pipeline, "link_damaged")
        );
    }

    #[test]
    fn missing_files_and_folders_are_input_failures() {
        let failure = read_pipeline("no/such/file.hexlode").unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Input, "pipeline_missing")
        );
        let folder = tempfile::tempdir().unwrap();
        let failure = read_pipeline(folder.path().to_str().unwrap()).unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Input, "pipeline_unreadable")
        );
    }

    #[test]
    fn oversized_files_are_refused_without_reading_them_whole() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("big.hexlode");
        let file = File::create(&path).unwrap();
        file.set_len(MAX_PIPELINE_FILE_BYTES as u64 + 10).unwrap();
        let failure = read_pipeline(path.to_str().unwrap()).unwrap_err();
        assert_eq!(
            (failure.exit, failure.code.as_str()),
            (Exit::Pipeline, "too_large")
        );
    }
}
