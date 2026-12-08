//! Item types: what travels along connections and what nodes accept and produce. Mirrors
//! `src/features/engine/item-types.ts`.
//!
//! Every format belongs to exactly one kind, so an item type (`kind:format`, such as
//! `image:png`) is identified by its format alone. A set of item types is a small bit set.

use serde::{Serialize, Serializer};

/// What an item is: an image, data (JSON or text) or a document (PDF or ICO).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum ItemKind {
    /// Pixels Hexlode decodes and encodes.
    Image,
    /// JSON or text a node makes, such as a palette.
    Data,
    /// A finished file Hexlode makes but does not edit further.
    Document,
}

impl ItemKind {
    /// The kind as the browser names it.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Image => "image",
            Self::Data => "data",
            Self::Document => "document",
        }
    }

    const fn noun(self) -> &'static str {
        match self {
            Self::Image => "images",
            Self::Data => "data",
            Self::Document => "documents",
        }
    }

    /// The formats of this kind, in catalogue order.
    pub fn formats(self) -> &'static [ItemFormat] {
        match self {
            Self::Image => &[
                ItemFormat::Jpeg,
                ItemFormat::Png,
                ItemFormat::Webp,
                ItemFormat::Avif,
                ItemFormat::Jxl,
                ItemFormat::Qoi,
                ItemFormat::Heic,
            ],
            Self::Data => &[ItemFormat::Json, ItemFormat::Text],
            Self::Document => &[ItemFormat::Pdf, ItemFormat::Ico],
        }
    }
}

impl Serialize for ItemKind {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

/// The format of an item. Image formats first, in the order the browser lists them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum ItemFormat {
    /// JPEG image.
    Jpeg,
    /// PNG image.
    Png,
    /// WebP image.
    Webp,
    /// AVIF image.
    Avif,
    /// JPEG XL image.
    Jxl,
    /// QOI image.
    Qoi,
    /// HEIC image: decoded, never encoded.
    Heic,
    /// JSON data.
    Json,
    /// Plain text data.
    Text,
    /// PDF document.
    Pdf,
    /// ICO document.
    Ico,
}

impl ItemFormat {
    /// Every format, image formats first.
    pub const ALL: [Self; 11] = [
        Self::Jpeg,
        Self::Png,
        Self::Webp,
        Self::Avif,
        Self::Jxl,
        Self::Qoi,
        Self::Heic,
        Self::Json,
        Self::Text,
        Self::Pdf,
        Self::Ico,
    ];

    /// The image formats Hexlode writes. HEIC is decoded but never encoded.
    pub const ENCODABLE: [Self; 6] = [
        Self::Jpeg,
        Self::Png,
        Self::Webp,
        Self::Avif,
        Self::Jxl,
        Self::Qoi,
    ];

    /// The formats whose encoders take a quality setting.
    pub const LOSSY: [Self; 4] = [Self::Jpeg, Self::Webp, Self::Avif, Self::Jxl];

    /// The kind this format belongs to.
    pub const fn kind(self) -> ItemKind {
        match self {
            Self::Jpeg
            | Self::Png
            | Self::Webp
            | Self::Avif
            | Self::Jxl
            | Self::Qoi
            | Self::Heic => ItemKind::Image,
            Self::Json | Self::Text => ItemKind::Data,
            Self::Pdf | Self::Ico => ItemKind::Document,
        }
    }

    /// The format as the browser names it, such as `jpeg`.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Jpeg => "jpeg",
            Self::Png => "png",
            Self::Webp => "webp",
            Self::Avif => "avif",
            Self::Jxl => "jxl",
            Self::Qoi => "qoi",
            Self::Heic => "heic",
            Self::Json => "json",
            Self::Text => "text",
            Self::Pdf => "pdf",
            Self::Ico => "ico",
        }
    }

    /// Reads a format name as the browser writes it.
    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|format| format.as_str() == text)
    }

    /// The name people read, such as `JPEG XL`.
    pub const fn label(self) -> &'static str {
        match self {
            Self::Jpeg => "JPEG",
            Self::Png => "PNG",
            Self::Webp => "WebP",
            Self::Avif => "AVIF",
            Self::Jxl => "JPEG XL",
            Self::Qoi => "QOI",
            Self::Heic => "HEIC",
            Self::Json => "JSON",
            Self::Text => "text",
            Self::Pdf => "PDF",
            Self::Ico => "ICO",
        }
    }

    /// The file extension, without its dot. Image extensions match `IMAGE_EXTENSIONS`.
    pub const fn extension(self) -> &'static str {
        match self {
            Self::Jpeg => "jpg",
            Self::Png => "png",
            Self::Webp => "webp",
            Self::Avif => "avif",
            Self::Jxl => "jxl",
            Self::Qoi => "qoi",
            Self::Heic => "heic",
            Self::Json => "json",
            Self::Text => "txt",
            Self::Pdf => "pdf",
            Self::Ico => "ico",
        }
    }

    /// Whether this is an image format.
    pub const fn is_image(self) -> bool {
        matches!(self.kind(), ItemKind::Image)
    }

    /// The item type, such as `image:png`.
    pub fn item_type(self) -> String {
        format!("{}:{}", self.kind().as_str(), self.as_str())
    }

    const fn bit(self) -> u16 {
        1 << (self as u16)
    }
}

impl std::fmt::Display for ItemFormat {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.as_str())
    }
}

impl Serialize for ItemFormat {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

/// A set of item types. Iterates in catalogue order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub struct ItemTypeSet(u16);

impl ItemTypeSet {
    /// No item types.
    pub const EMPTY: Self = Self(0);
    /// Every image type.
    pub const ALL_IMAGES: Self = Self(0b111_1111);
    /// Every item type: images, data and documents.
    pub const ALL_ITEMS: Self = Self(0b111_1111_1111);

    /// The set of the given formats.
    pub fn of(formats: &[ItemFormat]) -> Self {
        Self(formats.iter().fold(0, |bits, format| bits | format.bit()))
    }

    /// The set holding one format.
    pub const fn single(format: ItemFormat) -> Self {
        Self(format.bit())
    }

    /// Every type of a kind.
    pub fn kind(kind: ItemKind) -> Self {
        Self::of(kind.formats())
    }

    /// Whether the set holds the format.
    pub const fn contains(self, format: ItemFormat) -> bool {
        self.0 & format.bit() != 0
    }

    /// Whether the set is empty.
    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }

    /// How many types the set holds.
    pub const fn len(self) -> usize {
        self.0.count_ones() as usize
    }

    /// The types in both sets.
    #[must_use]
    pub const fn intersect(self, other: Self) -> Self {
        Self(self.0 & other.0)
    }

    /// The types in either set.
    #[must_use]
    pub const fn union(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    /// The types in this set and not in the other.
    #[must_use]
    pub const fn without(self, other: Self) -> Self {
        Self(self.0 & !other.0)
    }

    /// Whether every type in this set is in the other.
    pub const fn is_subset(self, other: Self) -> bool {
        self.0 & !other.0 == 0
    }

    /// The set with one more format.
    #[must_use]
    pub const fn with(self, format: ItemFormat) -> Self {
        Self(self.0 | format.bit())
    }

    /// The formats in the set, in catalogue order.
    pub fn formats(self) -> impl Iterator<Item = ItemFormat> {
        ItemFormat::ALL
            .into_iter()
            .filter(move |format| self.contains(*format))
    }

    /// The first format of a kind in the set, in catalogue order.
    pub fn first_of_kind(self, kind: ItemKind) -> Option<ItemFormat> {
        self.formats().find(|format| format.kind() == kind)
    }

    /// The set's types grouped by kind, kinds and formats in catalogue order.
    fn groups(self) -> Vec<(ItemKind, Vec<ItemFormat>)> {
        let mut groups: Vec<(ItemKind, Vec<ItemFormat>)> = Vec::new();
        for format in self.formats() {
            match groups.iter_mut().find(|(kind, _)| *kind == format.kind()) {
                Some((_, formats)) => formats.push(format),
                None => groups.push((format.kind(), vec![format])),
            }
        }
        groups
    }

    /// "PNG images", "JPEG or PNG images", "images", "JSON or text data".
    pub fn describe(self, conjunction: Conjunction) -> String {
        let parts: Vec<String> = self
            .groups()
            .into_iter()
            .map(|(kind, formats)| {
                if formats.len() == kind.formats().len() {
                    return kind.noun().to_owned();
                }
                let labels: Vec<String> = formats.iter().map(|f| f.label().to_owned()).collect();
                format!("{} {}", join_words(&labels, conjunction), kind.noun())
            })
            .collect();
        join_words(&parts, conjunction)
    }

    /// Short connection label: "PNG only", "JPEG and PNG only", "Images only".
    pub fn narrowing_label(self) -> String {
        let parts: Vec<String> = self
            .groups()
            .into_iter()
            .map(|(kind, formats)| {
                if formats.len() == kind.formats().len() {
                    return kind.noun().to_owned();
                }
                let labels: Vec<String> = formats.iter().map(|f| f.label().to_owned()).collect();
                join_words(&labels, Conjunction::And)
            })
            .collect();
        let label = format!("{} only", join_words(&parts, Conjunction::And));
        let mut characters = label.chars();
        match characters.next() {
            Some(first) => first.to_uppercase().chain(characters).collect(),
            None => label,
        }
    }
}

impl Serialize for ItemTypeSet {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(self.formats().map(ItemFormat::item_type))
    }
}

/// The word joining the last two parts of a list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Conjunction {
    /// "PNG and JPEG".
    And,
    /// "PNG or JPEG".
    Or,
}

fn join_words(words: &[String], conjunction: Conjunction) -> String {
    let word = match conjunction {
        Conjunction::And => "and",
        Conjunction::Or => "or",
    };
    match words {
        [] => String::new(),
        [only] => only.clone(),
        [rest @ .., last] => format!("{} {word} {last}", rest.join(", ")),
    }
}

/// What keeping each format produces: HEIC images may come out as JPEG or PNG, because Hexlode
/// decodes HEIC but does not write it.
pub fn kept_types(types: ItemTypeSet) -> ItemTypeSet {
    if !types.contains(ItemFormat::Heic) {
        return types;
    }
    types
        .without(ItemTypeSet::single(ItemFormat::Heic))
        .with(ItemFormat::Jpeg)
        .with(ItemFormat::Png)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_types_like_the_browser() {
        let png = ItemTypeSet::single(ItemFormat::Png);
        assert_eq!(png.describe(Conjunction::Or), "PNG images");
        let two = ItemTypeSet::of(&[ItemFormat::Png, ItemFormat::Jpeg]);
        assert_eq!(two.describe(Conjunction::Or), "JPEG or PNG images");
        assert_eq!(ItemTypeSet::ALL_IMAGES.describe(Conjunction::Or), "images");
        let data = ItemTypeSet::kind(ItemKind::Data);
        assert_eq!(data.describe(Conjunction::Or), "data");
        let mixed = ItemTypeSet::of(&[ItemFormat::Png, ItemFormat::Json]);
        assert_eq!(mixed.describe(Conjunction::And), "PNG images and JSON data");
        let three = ItemTypeSet::of(&[ItemFormat::Jpeg, ItemFormat::Png, ItemFormat::Webp]);
        assert_eq!(three.describe(Conjunction::Or), "JPEG, PNG or WebP images");
    }

    #[test]
    fn labels_narrowed_connections() {
        assert_eq!(
            ItemTypeSet::single(ItemFormat::Png).narrowing_label(),
            "PNG only"
        );
        let two = ItemTypeSet::of(&[ItemFormat::Png, ItemFormat::Jpeg]);
        assert_eq!(two.narrowing_label(), "JPEG and PNG only");
        assert_eq!(ItemTypeSet::ALL_IMAGES.narrowing_label(), "Images only");
    }

    #[test]
    fn set_operations_follow_set_rules() {
        let images = ItemTypeSet::ALL_IMAGES;
        let png = ItemTypeSet::single(ItemFormat::Png);
        assert!(png.is_subset(images));
        assert!(!images.is_subset(png));
        assert_eq!(images.intersect(png), png);
        assert_eq!(images.len(), 7);
        assert_eq!(ItemTypeSet::ALL_ITEMS.len(), 11);
        assert_eq!(images.without(png).len(), 6);
        assert!(ItemTypeSet::EMPTY.is_empty());
        assert_eq!(
            images.first_of_kind(ItemKind::Image),
            Some(ItemFormat::Jpeg)
        );
        assert_eq!(png.first_of_kind(ItemKind::Data), None);
    }

    #[test]
    fn keeping_heic_produces_jpeg_or_png() {
        let heic = ItemTypeSet::single(ItemFormat::Heic);
        let kept = kept_types(heic);
        assert!(!kept.contains(ItemFormat::Heic));
        assert!(kept.contains(ItemFormat::Jpeg));
        assert!(kept.contains(ItemFormat::Png));
        let webp = ItemTypeSet::single(ItemFormat::Webp);
        assert_eq!(kept_types(webp), webp);
    }

    #[test]
    fn formats_round_trip_through_their_names() {
        for format in ItemFormat::ALL {
            assert_eq!(ItemFormat::parse(format.as_str()), Some(format));
        }
        assert_eq!(ItemFormat::Png.item_type(), "image:png");
        assert_eq!(ItemFormat::Pdf.item_type(), "document:pdf");
        assert_eq!(ItemFormat::parse("gif"), None);
    }
}
