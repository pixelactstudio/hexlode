//! Pipeline links: a pipeline file, compressed, after the `#` of a link to the shared pipeline
//! tool page. The part after `#` is `<link version>.<base64url of the deflate-raw pipeline file>`,
//! as `pipeline-link.ts` writes it.

use std::io::{Read, Write};

use base64::Engine as _;
use base64::alphabet;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;

use crate::constants::{
    MAX_PIPELINE_LINK_BYTES, MAX_PIPELINE_LINK_PAYLOAD, PIPELINE_LINK_PATH, PIPELINE_LINK_VERSION,
};
use crate::error::{FileError, FileErrorCode, LinkError};
use crate::file::PipelineFile;
use crate::migrate::js_number_text;
use crate::validate::ValidPipeline;

/// Base64 as the browser's `atob` reads it once `-` and `_` are swapped back: padding optional,
/// stray bits after the last byte allowed.
const LENIENT: GeneralPurpose = GeneralPurpose::new(
    &alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::Indifferent)
        .with_decode_allow_trailing_bits(true),
);

/// The longest base64 text read from a link. Deflate never packs 2 MiB into less than this
/// would hold, so a longer payload is refused before decoding.
const MAX_ENCODED_PAYLOAD: usize = MAX_PIPELINE_LINK_BYTES;

/// Reads the pipeline from a link: a full URL, the part after `#`, or that part with its `#`.
pub fn decode_link(text: &str) -> Result<ValidPipeline, FileError> {
    let fragment = text.split_once('#').map_or(text, |(_, after)| after).trim();
    if fragment.is_empty() {
        return Err(FileError::new(
            FileErrorCode::LinkEmpty,
            "This link has no pipeline in it.",
        ));
    }
    let Some((version, payload)) = fragment.split_once('.') else {
        return Err(FileError::link_damaged());
    };
    let version = js_number_text(version);
    if !version.is_finite() || version.fract() != 0.0 || version < 1.0 {
        return Err(FileError::link_damaged());
    }
    if version > f64::from(PIPELINE_LINK_VERSION) {
        return Err(FileError::new(
            FileErrorCode::LinkNewerVersion,
            "This link was made by a newer version of Hexlode.",
        ));
    }
    let text = unpack(payload).ok_or_else(FileError::link_damaged)?;
    PipelineFile::import(&text).map_err(|error| match error.code {
        // A link that unpacks to something other than a pipeline file was cut or changed.
        FileErrorCode::NotPipelineFile | FileErrorCode::Damaged => FileError::link_damaged(),
        _ => error,
    })
}

/// Base64url, then deflate-raw, then UTF-8, with the unpacked size bounded.
fn unpack(payload: &str) -> Option<String> {
    if payload.len() > MAX_ENCODED_PAYLOAD {
        return None;
    }
    let base64: String = payload
        .chars()
        .filter(|character| !character.is_ascii_whitespace())
        .map(|character| match character {
            '-' => '+',
            '_' => '/',
            other => other,
        })
        .collect();
    let packed = LENIENT.decode(base64.trim_end_matches('=')).ok()?;
    let mut bytes = Vec::new();
    DeflateDecoder::new(packed.as_slice())
        .take(MAX_PIPELINE_LINK_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > MAX_PIPELINE_LINK_BYTES {
        return None;
    }
    String::from_utf8(bytes).ok()
}

/// The part after `#` that carries a pipeline file.
pub fn link_payload(file: &PipelineFile) -> Result<String, LinkError> {
    let text = serde_json::to_string(file).map_err(|error| LinkError::Pack(error.to_string()))?;
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(text.as_bytes())
        .map_err(|error| LinkError::Pack(error.to_string()))?;
    let packed = encoder
        .finish()
        .map_err(|error| LinkError::Pack(error.to_string()))?;
    let payload = format!("{PIPELINE_LINK_VERSION}.{}", URL_SAFE_NO_PAD.encode(packed));
    if payload.len() > MAX_PIPELINE_LINK_PAYLOAD {
        return Err(LinkError::TooLong);
    }
    Ok(payload)
}

/// A link to a Hexlode at `origin`, such as `https://hexlode.app`, that opens the pipeline as a
/// pipeline tool page.
pub fn link_url(origin: &str, file: &PipelineFile) -> Result<String, LinkError> {
    let origin = origin.trim_end_matches('/');
    Ok(format!(
        "{origin}{PIPELINE_LINK_PATH}#{}",
        link_payload(file)?
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file::{Connection, NodePosition, Pipeline, PipelineNode};
    use serde_json::{Map, json};

    fn node(id: &str, node_type: &str) -> PipelineNode {
        PipelineNode {
            id: id.to_owned(),
            node_type: node_type.to_owned(),
            settings: Map::new(),
            position: NodePosition { x: 0.0, y: 0.0 },
        }
    }

    fn sample() -> PipelineFile {
        PipelineFile::new(
            "Shared",
            Pipeline {
                nodes: vec![node("files", "files"), node("output", "output")],
                connections: vec![Connection {
                    id: "c1".to_owned(),
                    source: "files".to_owned(),
                    source_port: "out".to_owned(),
                    target: "output".to_owned(),
                }],
            },
        )
    }

    fn pack(text: &str) -> String {
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(text.as_bytes()).unwrap();
        format!("1.{}", URL_SAFE_NO_PAD.encode(encoder.finish().unwrap()))
    }

    fn code(text: &str) -> FileErrorCode {
        decode_link(text).unwrap_err().code
    }

    #[test]
    fn links_round_trip() {
        let file = sample();
        let payload = link_payload(&file).unwrap();
        assert!(payload.starts_with("1."));
        assert_eq!(decode_link(&payload).unwrap().file, file);
        assert_eq!(decode_link(&format!("#{payload}")).unwrap().file, file);
        let url = link_url("https://hexlode.app/", &file).unwrap();
        assert!(url.starts_with("https://hexlode.app/tools/shared#1."));
        assert_eq!(decode_link(&url).unwrap().file, file);
    }

    #[test]
    fn padded_payloads_still_read() {
        let file = sample();
        let payload = link_payload(&file).unwrap();
        assert_eq!(decode_link(&format!("{payload}==")).unwrap().file, file);
    }

    #[test]
    fn empty_links_say_so() {
        let error = decode_link("#").unwrap_err();
        assert_eq!(error.code, FileErrorCode::LinkEmpty);
        assert_eq!(error.message, "This link has no pipeline in it.");
        assert_eq!(code(""), FileErrorCode::LinkEmpty);
        assert_eq!(
            code("https://hexlode.app/tools/shared#"),
            FileErrorCode::LinkEmpty
        );
    }

    #[test]
    fn damaged_links_are_refused() {
        for text in [
            "abc", ".abc", "x.abc", "0.abc", "1.5.abc", "1.!!!", "1.abcd",
        ] {
            let error = decode_link(text).unwrap_err();
            assert_eq!(error.code, FileErrorCode::LinkDamaged, "{text}");
            assert_eq!(
                error.message,
                "This link is damaged or incomplete. Ask for it again."
            );
        }
        assert_eq!(code(&pack("not json")), FileErrorCode::LinkDamaged);
        assert_eq!(
            code(&pack(r#"{"format":"other"}"#)),
            FileErrorCode::LinkDamaged
        );
        let payload = link_payload(&sample()).unwrap();
        assert_eq!(
            code(&payload[..payload.len() / 2]),
            FileErrorCode::LinkDamaged
        );
    }

    #[test]
    fn newer_links_say_so() {
        let error = decode_link("2.abc").unwrap_err();
        assert_eq!(error.code, FileErrorCode::LinkNewerVersion);
        assert_eq!(
            error.message,
            "This link was made by a newer version of Hexlode."
        );
    }

    #[test]
    fn graph_errors_pass_through() {
        let text = json!({
            "format": "hexlode-pipeline",
            "version": 2,
            "name": "Loop",
            "pipeline": { "nodes": [{ "id": "a", "type": "sparkle", "settings": {}, "position": { "x": 0, "y": 0 } }], "connections": [] },
        })
        .to_string();
        assert_eq!(code(&pack(&text)), FileErrorCode::UnknownNodes);
    }

    #[test]
    fn inflate_bombs_stop_at_the_limit() {
        let bomb = " ".repeat(MAX_PIPELINE_LINK_BYTES + 1);
        assert_eq!(code(&pack(&bomb)), FileErrorCode::LinkDamaged);
    }

    #[test]
    fn large_pipelines_do_not_fit() {
        let mut seed: u64 = 0x2545_f491_4f6c_dd1d;
        let nodes = (0..800)
            .map(|index| {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                node(
                    &format!("{index}-{seed:016x}{:016x}", seed.rotate_left(29)),
                    "resize",
                )
            })
            .collect();
        let file = PipelineFile::new(
            "Large",
            Pipeline {
                nodes,
                connections: Vec::new(),
            },
        );
        assert_eq!(link_payload(&file), Err(LinkError::TooLong));
    }
}
