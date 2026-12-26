//! Data items (JSON and text) and document items (PDF and ICO) that nodes make from images, and
//! the name helpers they share, as `file-items/file-item.ts` defines them.

use std::fmt::Write as _;
use std::sync::{Arc, OnceLock};

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::output::EncoderSettings;
use serde::Serialize;

use crate::error::{NodeError, codes};
use crate::item::{ImageMetadata, ImagePayload, Item, ItemMeta, Payload, SourceMeta};
use crate::pixels::Pixels;

/// A finished file of a data or document format (`fileItem`).
pub(crate) fn file_item(
    format: ItemFormat,
    name: String,
    bytes: Vec<u8>,
    source: SourceMeta,
) -> Item {
    let meta = ItemMeta {
        kind: format.kind(),
        format,
        name,
        size: Some(bytes.len() as u64),
        width: None,
        height: None,
        orientation: None,
        source,
    };
    Item::file(meta, bytes)
}

/// A text item (`textItem`).
pub(crate) fn text_item(name: String, content: &str, source: SourceMeta) -> Item {
    file_item(ItemFormat::Text, name, content.as_bytes().to_vec(), source)
}

/// A JSON item written with two spaces of indentation and a final newline, as
/// `JSON.stringify(value, null, 2)` writes it (`jsonItem`).
pub(crate) fn json_item(
    name: String,
    value: &impl Serialize,
    source: SourceMeta,
) -> Result<Item, NodeError> {
    let mut text = serde_json::to_string_pretty(value).map_err(|error| {
        NodeError::new(
            codes::CODEC_FAILED,
            format!("The JSON could not be written: {error}"),
        )
    })?;
    text.push('\n');
    Ok(file_item(ItemFormat::Json, name, text.into_bytes(), source))
}

/// An encoded image a node made, with the pixels it was encoded from.
pub(crate) fn encoded_image(
    name: String,
    bytes: Vec<u8>,
    pixels: Pixels,
    encode: EncoderSettings,
    source: SourceMeta,
) -> Item {
    let format = encode.format();
    let cell = OnceLock::new();
    let (width, height) = (pixels.width, pixels.height);
    let _ = cell.set(Arc::new(pixels));
    Item {
        meta: ItemMeta {
            kind: format.kind(),
            format,
            name,
            size: Some(bytes.len() as u64),
            width: Some(width),
            height: Some(height),
            orientation: None,
            source,
        },
        payload: Payload::Image(ImagePayload {
            encoded: Some(Arc::new(bytes)),
            pixels: Arc::new(cell),
            metadata: ImageMetadata::default(),
            encode: Some(encode),
            pending_strip: Vec::new(),
        }),
    }
}

/// An image a node drew, waiting to be encoded.
pub(crate) fn drawn_image(
    name: String,
    format: ItemFormat,
    pixels: Pixels,
    source: SourceMeta,
) -> Item {
    let cell = OnceLock::new();
    let (width, height) = (pixels.width, pixels.height);
    let _ = cell.set(Arc::new(pixels));
    Item {
        meta: ItemMeta {
            kind: format.kind(),
            format,
            name,
            size: None,
            width: Some(width),
            height: Some(height),
            orientation: None,
            source,
        },
        payload: Payload::Image(ImagePayload {
            encoded: None,
            pixels: Arc::new(cell),
            metadata: ImageMetadata::default(),
            encode: None,
            pending_strip: Vec::new(),
        }),
    }
}

/// The part of a path after its last `/`.
pub(crate) fn leaf_of(name: &str) -> &str {
    name.rfind('/').map_or(name, |slash| &name[slash + 1..])
}

/// Percent-encodes every byte of `value` but letters, digits, `-_.!~*'()` and those in `kept`.
fn percent_encode(value: &str, kept: &[u8]) -> String {
    let bytes = value.as_bytes();
    let mut encoded = String::with_capacity(bytes.len());
    for (at, &byte) in bytes.iter().enumerate() {
        // A `%` that already starts an encoded byte stays, when `%` is kept.
        let stray = byte == b'%'
            && !bytes
                .get(at + 1..at + 3)
                .is_some_and(|digits| digits.iter().all(u8::is_ascii_hexdigit));
        if byte.is_ascii_alphanumeric()
            || b"-_.!~*'()".contains(&byte)
            || (kept.contains(&byte) && !stray)
        {
            encoded.push(char::from(byte));
        } else {
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}

/// A file name as the last part of a URL, so spaces, commas, `#` and `?` stay part of the name
/// (`urlOfName`).
pub(crate) fn url_of_name(name: &str) -> String {
    percent_encode(name, b"")
}

/// A URL or path as typed, with what a URL cannot hold encoded. What is already encoded stays.
/// `?` and `#` are encoded too: a file name follows, so neither may start a query or a fragment
/// (`urlOfPath`).
pub(crate) fn url_of_path(path: &str) -> String {
    percent_encode(path, b";,/:@&=+$[]%")
}

/// Text for a quoted HTML attribute (`escapeAttribute`).
pub(crate) fn escape_attribute(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// The part of a path up to and including its last `/`.
pub(crate) fn folder_of(name: &str) -> &str {
    name.rfind('/').map_or("", |slash| &name[..=slash])
}

/// The name without folders or extension (`stemOf`).
pub(crate) fn stem_of(name: &str) -> &str {
    let leaf = leaf_of(name);
    match leaf.rfind('.') {
        Some(dot) if dot > 0 => &leaf[..dot],
        _ => leaf,
    }
}

/// The end of the leaf's stem: where its extension's dot is, or the end of the name.
fn stem_end(name: &str) -> usize {
    let start = name.rfind('/').map_or(0, |slash| slash + 1);
    match name.rfind('.') {
        Some(dot) if dot > start => dot,
        _ => name.len(),
    }
}

/// `trip/photo.jpg` with ending `.palette.json` becomes `trip/photo.palette.json`
/// (`nameWithEnding`).
pub(crate) fn name_with_ending(name: &str, ending: &str) -> String {
    format!("{}{ending}", &name[..stem_end(name)])
}

/// `trip/photo.jpg` with suffix `-2` becomes `trip/photo-2.jpg` (`nameWithSuffix`).
pub(crate) fn name_with_suffix(name: &str, suffix: &str) -> String {
    let end = stem_end(name);
    format!("{}{suffix}{}", &name[..end], &name[end..])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source() -> SourceMeta {
        SourceMeta {
            size: 3,
            format: ItemFormat::Png,
            width: None,
            height: None,
        }
    }

    #[test]
    fn names_follow_the_browser() {
        assert_eq!(stem_of("trip/photo.jpg"), "photo");
        assert_eq!(stem_of(".hidden"), ".hidden");
        assert_eq!(stem_of("trip.v2/photo"), "photo");
        assert_eq!(folder_of("trip/day/photo.jpg"), "trip/day/");
        assert_eq!(folder_of("photo.jpg"), "");
        assert_eq!(
            name_with_ending("trip/photo.jpg", ".html"),
            "trip/photo.html"
        );
        assert_eq!(
            name_with_ending("trip.v2/photo", ".html"),
            "trip.v2/photo.html"
        );
        assert_eq!(name_with_ending(".hidden", ".json"), ".hidden.json");
        assert_eq!(
            name_with_suffix("trip/photo.jpg", "-480w"),
            "trip/photo-480w.jpg"
        );
        assert_eq!(name_with_suffix("trip.v2/photo", "-2"), "trip.v2/photo-2");
    }

    #[test]
    fn json_items_are_indented_with_a_final_newline() {
        #[derive(Serialize)]
        struct Value {
            b: u32,
            a: &'static str,
        }
        let item = json_item("v.json".to_owned(), &Value { b: 1, a: "x" }, source()).unwrap();
        let Payload::File(file) = &item.payload else {
            panic!("expected a file");
        };
        assert_eq!(
            file.bytes.as_slice(),
            b"{\n  \"b\": 1,\n  \"a\": \"x\"\n}\n"
        );
        assert_eq!(item.meta.format, ItemFormat::Json);
        assert_eq!(item.meta.size, Some(file.bytes.len() as u64));
    }
}
