//! Removes metadata by the rules of the Strip metadata node.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::exif::{TAG_COPYRIGHT, keeps_orientation, read_block, write_block};
use crate::types::Metadata;

/// What Strip metadata removes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StripMode {
    /// Everything except a non-default orientation.
    #[default]
    All,
    /// GPS data and the location fields of XMP.
    Location,
    /// Everything except the copyright and a non-default orientation.
    Copyright,
}

/// The settings of the Strip metadata node.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StripKeep {
    pub mode: StripMode,
    /// The profile describes the pixels' colours; removing it can change how they look.
    pub keep_colour_profile: bool,
}

impl Default for StripKeep {
    fn default() -> Self {
        Self {
            mode: StripMode::All,
            keep_colour_profile: true,
        }
    }
}

fn strip_exif(exif: &[u8], mode: StripMode) -> Option<Vec<u8>> {
    let mut block = read_block(exif)?;
    if mode == StripMode::Location {
        block.gps.clear();
        return Some(write_block(&block));
    }
    let little_endian = block.little_endian;
    block.ifd0.retain(|entry| {
        (mode == StripMode::Copyright && entry.tag == TAG_COPYRIGHT)
            || keeps_orientation(entry, little_endian)
    });
    if block.ifd0.is_empty() {
        return None;
    }
    block.exif.clear();
    block.gps.clear();
    Some(write_block(&block))
}

/// Returns the metadata Strip metadata leaves. Orientation is kept unless it is the default, so
/// stripped photos still display upright.
pub fn stripped(metadata: &Metadata, keep: &StripKeep) -> Metadata {
    let metadata = metadata.normalized();
    let mut result = Metadata::default();
    if keep.keep_colour_profile {
        result.icc = metadata.icc;
    }
    result.exif = metadata
        .exif
        .as_deref()
        .and_then(|exif| strip_exif(exif, keep.mode));
    if keep.mode == StripMode::All {
        return result;
    }
    result.xmp = metadata
        .xmp
        .as_deref()
        .and_then(|xmp| match keep.mode {
            StripMode::Location => Some(strip_xmp_location(xmp)),
            _ => copyright_only_xmp(xmp),
        })
        .filter(|xmp| !xmp.is_empty());
    result
}

/// Whether a byte is a `\w` character of a JavaScript regular expression.
fn is_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

/// Whether a byte is `\s` in the ASCII range.
fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c)
}

/// The end of a location property name starting at `at`, matching
/// `exif:GPS\w*|photoshop:(City|State|Country)|Iptc4xmpCore:(Location|CountryCode)|Iptc4xmpExt:Location\w*`.
fn location_name_end(xmp: &[u8], at: usize) -> Option<usize> {
    let rest = xmp.get(at..)?;
    let word_run = |from: usize| {
        from + xmp.get(from..).map_or(0, |tail| {
            tail.iter().take_while(|&&byte| is_word(byte)).count()
        })
    };
    for prefix in [&b"exif:GPS"[..], b"Iptc4xmpExt:Location"] {
        if rest.starts_with(prefix) {
            return Some(word_run(at + prefix.len()));
        }
    }
    [
        &b"photoshop:City"[..],
        b"photoshop:State",
        b"photoshop:Country",
        b"Iptc4xmpCore:Location",
        b"Iptc4xmpCore:CountryCode",
    ]
    .into_iter()
    .find(|name| rest.starts_with(name))
    .map(|name| at + name.len())
}

/// Finds the first occurrence of a byte at or after a position, remembering the last answer, so
/// a pass whose positions do not decrease scans the text once.
struct NextByte<'a> {
    xmp: &'a [u8],
    byte: u8,
    from: usize,
    found: Option<usize>,
}

impl<'a> NextByte<'a> {
    fn new(xmp: &'a [u8], byte: u8) -> Self {
        Self {
            xmp,
            byte,
            from: 0,
            found: crate::bytes::find(xmp, byte, 0),
        }
    }

    fn at_or_after(&mut self, at: usize) -> Option<usize> {
        let known = at >= self.from && self.found.is_none_or(|found| found >= at);
        if !known {
            self.from = at;
            self.found = crate::bytes::find(self.xmp, self.byte, at);
        }
        self.found
    }
}

/// Every closing tag `</name>`, by name, at the positions of its `<`.
fn closing_tags(xmp: &[u8]) -> HashMap<&[u8], Vec<usize>> {
    let mut tags: HashMap<&[u8], Vec<usize>> = HashMap::new();
    let mut open: Vec<usize> = Vec::new();
    for (index, &byte) in xmp.iter().enumerate() {
        if byte == b'<' && xmp.get(index + 1) == Some(&b'/') {
            open.push(index);
        } else if byte == b'>' {
            for start in open.drain(..) {
                if start + 2 <= index {
                    tags.entry(&xmp[start + 2..index]).or_default().push(start);
                }
            }
        }
    }
    tags
}

/// Removes, like the web app's regular expressions and in the same order, location elements
/// with their content, empty location elements, then location attributes.
fn strip_xmp_location(xmp: &[u8]) -> Vec<u8> {
    let without_elements = remove_elements(xmp);
    let without_empty = remove_empty_elements(&without_elements);
    remove_attributes(&without_empty)
}

/// `<(NAME)\b[^>]*?(?:/>|>[\s\S]*?</\1>)`
fn remove_elements(xmp: &[u8]) -> Vec<u8> {
    let closing = closing_tags(xmp);
    let mut next_close = NextByte::new(xmp, b'>');
    replace_matches(xmp, |at| {
        if xmp[at] != b'<' {
            return None;
        }
        let name_end = location_name_end(xmp, at + 1)?;
        if xmp.get(name_end).is_some_and(|&byte| is_word(byte)) {
            return None;
        }
        let close = next_close.at_or_after(name_end)?;
        if close > name_end && xmp[close - 1] == b'/' {
            return Some(close + 1);
        }
        let name = &xmp[at + 1..name_end];
        let positions = closing.get(name)?;
        let index = positions.partition_point(|&position| position <= close);
        positions.get(index).map(|&start| start + name.len() + 3)
    })
}

/// `<(NAME)\b[^>]*/>`
fn remove_empty_elements(xmp: &[u8]) -> Vec<u8> {
    let mut next_close = NextByte::new(xmp, b'>');
    replace_matches(xmp, |at| {
        if xmp[at] != b'<' {
            return None;
        }
        let name_end = location_name_end(xmp, at + 1)?;
        if xmp.get(name_end).is_some_and(|&byte| is_word(byte)) {
            return None;
        }
        let close = next_close.at_or_after(name_end)?;
        (close > name_end && xmp[close - 1] == b'/').then_some(close + 1)
    })
}

/// `\s(NAME)="[^"]*"`
fn remove_attributes(xmp: &[u8]) -> Vec<u8> {
    let mut next_quote = NextByte::new(xmp, b'"');
    replace_matches(xmp, |at| {
        if !is_space(xmp[at]) {
            return None;
        }
        let name_end = location_name_end(xmp, at + 1)?;
        if xmp.get(name_end..name_end + 2) != Some(b"=\"".as_slice()) {
            return None;
        }
        next_quote.at_or_after(name_end + 2).map(|quote| quote + 1)
    })
}

/// Copies `xmp`, leaving out each match. `match_at` returns where a match starting at a
/// position ends. Matches are found left to right and never overlap.
fn replace_matches(xmp: &[u8], mut match_at: impl FnMut(usize) -> Option<usize>) -> Vec<u8> {
    let mut output = Vec::with_capacity(xmp.len());
    let mut at = 0;
    while at < xmp.len() {
        match match_at(at) {
            Some(end) if end > at => at = end,
            _ => {
                output.push(xmp[at]);
                at += 1;
            }
        }
    }
    output
}

/// An XMP packet holding only the first `dc:rights` element, or `None` without one.
fn copyright_only_xmp(xmp: &[u8]) -> Option<Vec<u8>> {
    const OPEN: &[u8] = b"<dc:rights";
    const CLOSE: &[u8] = b"</dc:rights>";
    let mut from = 0;
    let start = loop {
        let found = find_bytes(xmp, OPEN, from)?;
        let after = found + OPEN.len();
        if !xmp.get(after).is_some_and(|&byte| is_word(byte)) {
            break found;
        }
        from = found + 1;
    };
    let close = find_bytes(xmp, CLOSE, start + OPEN.len())?;
    let rights = &xmp[start..close + CLOSE.len()];
    let mut packet = Vec::new();
    packet.extend_from_slice(b"<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">");
    packet
        .extend_from_slice(b"<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">");
    packet.extend_from_slice(
        b"<rdf:Description rdf:about=\"\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\">",
    );
    packet.extend_from_slice(rights);
    packet.extend_from_slice(b"</rdf:Description></rdf:RDF></x:xmpmeta>");
    Some(packet)
}

/// The index of the first occurrence of `needle` at or after `from`.
fn find_bytes(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    haystack
        .get(from..)?
        .windows(needle.len())
        .position(|window| window == needle)
        .map(|index| from + index)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn location(xmp: &str) -> String {
        String::from_utf8(strip_xmp_location(xmp.as_bytes())).expect("utf-8")
    }

    #[test]
    fn location_elements_attributes_and_empty_elements_are_removed() {
        let xmp = concat!(
            r#"<rdf:Description exif:GPSLatitude="51,30N" dc:format="image/jpeg" "#,
            r#"photoshop:City="London">"#,
            "<exif:GPSLongitude>0,7W</exif:GPSLongitude>",
            "<Iptc4xmpExt:LocationShown><rdf:Bag/></Iptc4xmpExt:LocationShown>",
            "<photoshop:Country/>",
            "<photoshop:Cityscape>kept</photoshop:Cityscape>",
            "<dc:title>Bridge</dc:title></rdf:Description>",
        );
        assert_eq!(
            location(xmp),
            concat!(
                r#"<rdf:Description dc:format="image/jpeg">"#,
                "<photoshop:Cityscape>kept</photoshop:Cityscape>",
                "<dc:title>Bridge</dc:title></rdf:Description>",
            )
        );
    }

    #[test]
    fn an_unclosed_location_element_stays() {
        assert_eq!(location("<exif:GPSAltitude>1"), "<exif:GPSAltitude>1");
    }

    #[test]
    fn copyright_mode_keeps_only_the_rights() {
        let xmp =
            b"<x><dc:creator>Ada</dc:creator><dc:rights><rdf:Alt>(c)</rdf:Alt></dc:rights></x>";
        let kept = String::from_utf8(copyright_only_xmp(xmp).expect("rights")).expect("utf-8");
        assert!(kept.contains("<dc:rights><rdf:Alt>(c)</rdf:Alt></dc:rights>"));
        assert!(!kept.contains("Ada"));
        assert_eq!(
            copyright_only_xmp(b"<dc:rightsHolder>x</dc:rightsHolder>"),
            None
        );
    }
}
