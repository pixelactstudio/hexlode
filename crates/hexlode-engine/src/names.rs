//! Gives every delivered file a unique, safe relative path (`createNameResolver`).
//!
//! On top of the browser's rules, the native resolver also replaces control characters, trims
//! the trailing dots and spaces Windows drops, renames Windows device names such as `CON`, and
//! shortens segments longer than file systems allow.

use std::collections::HashSet;

/// The fallback name of a file whose name is empty.
pub const DEFAULT_FILE_NAME: &str = "hexlode-output";
/// The longest path segment, in bytes. Most file systems allow 255.
pub const MAX_SEGMENT_BYTES: usize = 240;

const WINDOWS_DEVICES: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// Resolves names for one delivery. Duplicates get a number (`photo.jpg`, `photo-2.jpg`), and
/// names compare without case because common file systems do.
#[derive(Debug, Default)]
pub struct NameResolver {
    used: HashSet<String>,
}

/// Cuts text to at most `max` bytes on a character boundary.
fn cut(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn clean_segment(segment: &str) -> String {
    let replaced: String = segment
        .chars()
        .map(|character| match character {
            '?' | '%' | '*' | ':' | '|' | '"' | '<' | '>' => '-',
            control if control.is_control() => '-',
            other => other,
        })
        .collect();
    replaced.trim().trim_end_matches(['.', ' ']).to_owned()
}

fn is_device(stem: &str) -> bool {
    let base = stem.split('.').next().unwrap_or(stem).trim_end();
    WINDOWS_DEVICES.contains(&base.to_ascii_lowercase().as_str())
}

/// Splits a leaf into stem and extension (with its dot) when the dot is not the first character.
fn split_leaf(leaf: &str) -> (&str, &str) {
    match leaf.rfind('.') {
        Some(dot) if dot > 0 => (&leaf[..dot], &leaf[dot..]),
        _ => (leaf, ""),
    }
}

fn safe_stem(stem: &str, extension: &str) -> String {
    let stem = if is_device(stem) {
        format!("_{stem}")
    } else {
        stem.to_owned()
    };
    // Room for the extension and a `-9999` suffix.
    let room = MAX_SEGMENT_BYTES.saturating_sub(extension.len() + 6).max(1);
    cut(&stem, room).to_owned()
}

impl NameResolver {
    /// A resolver with no names used yet.
    pub fn new() -> Self {
        Self::default()
    }

    /// The unique, safe path for a name, with `/` between segments.
    pub fn resolve(&mut self, name: &str) -> String {
        let mut segments: Vec<String> = name
            .replace('\\', "/")
            .split('/')
            .map(clean_segment)
            .filter(|segment| !segment.is_empty() && segment != "." && segment != "..")
            .map(|segment| {
                let (stem, extension) = split_leaf(&segment);
                format!("{}{}", safe_stem(stem, extension), cut(extension, 32))
            })
            .collect();
        let leaf = segments
            .pop()
            .unwrap_or_else(|| DEFAULT_FILE_NAME.to_owned());
        let directory = segments
            .iter()
            .fold(String::new(), |mut directory, segment| {
                directory.push_str(segment);
                directory.push('/');
                directory
            });
        let (stem, extension) = split_leaf(&leaf);
        let mut candidate = format!("{directory}{stem}{extension}");
        let mut counter = 2_u64;
        while self.used.contains(&candidate.to_lowercase()) {
            candidate = format!("{directory}{stem}-{counter}{extension}");
            counter += 1;
        }
        self.used.insert(candidate.to_lowercase());
        candidate
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn resolve_all(names: &[&str]) -> Vec<String> {
        let mut resolver = NameResolver::new();
        names.iter().map(|name| resolver.resolve(name)).collect()
    }

    #[test]
    fn duplicates_get_numbers_ignoring_case() {
        assert_eq!(
            resolve_all(&["photo.jpg", "Photo.JPG", "photo.jpg", "photo-2.jpg"]),
            ["photo.jpg", "Photo-2.JPG", "photo-3.jpg", "photo-2-2.jpg"]
        );
    }

    #[test]
    fn paths_stay_inside_the_delivery() {
        assert_eq!(
            resolve_all(&[
                "../../etc/passwd",
                "/abs/x.png",
                "a\\b\\c.png",
                "./a/./b.png"
            ]),
            ["etc/passwd", "abs/x.png", "a/b/c.png", "a/b.png"]
        );
    }

    #[test]
    fn unsafe_characters_are_replaced() {
        assert_eq!(
            resolve_all(&["what?.jpg", "a:b*c.png", "tab\there.png", " spaced .png"]),
            ["what-.jpg", "a-b-c.png", "tab-here.png", "spaced .png"]
        );
    }

    #[test]
    fn empty_names_fall_back() {
        assert_eq!(
            resolve_all(&["", "/", ".."]),
            ["hexlode-output", "hexlode-output-2", "hexlode-output-3"]
        );
        assert_eq!(resolve_all(&[".hidden"]), [".hidden"]);
    }

    #[test]
    fn windows_names_are_safe() {
        assert_eq!(
            resolve_all(&["CON.jpg", "con", "trailing. ", "dir./x.png"]),
            ["_CON.jpg", "_con", "trailing", "dir/x.png"]
        );
    }

    #[test]
    fn long_segments_are_shortened() {
        let long = format!("{}.png", "é".repeat(300));
        let resolved = resolve_all(&[&long]).remove(0);
        assert!(resolved.len() <= MAX_SEGMENT_BYTES);
        assert_eq!(
            resolved.rsplit_once('.').map(|(_, extension)| extension),
            Some("png")
        );
    }
}
