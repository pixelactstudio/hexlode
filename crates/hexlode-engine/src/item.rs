//! Items: the units that flow through a pipeline. An item is cheap to clone: its bytes, pixels and
//! metadata blocks are shared, and nodes make new items instead of changing the ones they get.

use std::sync::{Arc, OnceLock};

use hexlode_format::catalogue::output::EncoderSettings;
use hexlode_format::catalogue::StripMetadataSettings;
use hexlode_format::{ItemFormat, ItemKind};
use serde::Serialize;

use crate::pixels::{Pixels, display_size};

/// Small facts about an item, used for skips, routing, names and events (`ItemMeta`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemMeta {
    /// Image, data or document.
    pub kind: ItemKind,
    /// The item's format, which decides which nodes accept it.
    pub format: ItemFormat,
    /// Relative path including the extension, such as `trip/beach.jpg`.
    pub name: String,
    /// Encoded size in bytes, when the item has an encoded form.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    /// Stored width, for images.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    /// Stored height, for images.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// Camera orientation tag (1 to 8), for images. 5 to 8 display rotated a quarter turn.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orientation: Option<u16>,
    /// The file the item came from.
    pub source: SourceMeta,
}

/// What an item's source file was.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SourceMeta {
    /// File size in bytes.
    pub size: u64,
    /// File format.
    pub format: ItemFormat,
    /// Stored width.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    /// Stored height.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

impl ItemMeta {
    /// The orientation tag, 1 when the item has none.
    pub fn orientation(&self) -> u16 {
        self.orientation.unwrap_or(1)
    }

    /// Width and height as a viewer shows them, 0 when unknown (`displaySize`).
    pub fn display_size(&self) -> (u32, u32) {
        display_size(
            self.width.unwrap_or(0),
            self.height.unwrap_or(0),
            self.orientation(),
        )
    }
}

/// The metadata blocks an image carries, kept apart from its pixels.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ImageMetadata {
    /// A TIFF-structured EXIF block.
    pub exif: Option<Arc<[u8]>>,
    /// An XMP packet.
    pub xmp: Option<Arc<[u8]>>,
    /// An ICC colour profile.
    pub icc: Option<Arc<[u8]>>,
}

/// A metadata block.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MetadataPart {
    /// EXIF.
    Exif,
    /// XMP.
    Xmp,
    /// The ICC colour profile.
    Icc,
}

impl MetadataPart {
    /// The name the browser's warnings use.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Exif => "EXIF",
            Self::Xmp => "XMP",
            Self::Icc => "the colour profile",
        }
    }
}

impl ImageMetadata {
    /// Whether no block is present.
    pub fn is_empty(&self) -> bool {
        self.exif.is_none() && self.xmp.is_none() && self.icc.is_none()
    }

    /// The blocks present, in the order EXIF, XMP, ICC.
    pub fn parts(&self) -> Vec<MetadataPart> {
        [
            (MetadataPart::Exif, self.exif.is_some()),
            (MetadataPart::Xmp, self.xmp.is_some()),
            (MetadataPart::Icc, self.icc.is_some()),
        ]
        .into_iter()
        .filter_map(|(part, present)| present.then_some(part))
        .collect()
    }
}

/// Decoded pixels, shared by every item made from the same encoded file and filled on first use.
pub type PixelCell = Arc<OnceLock<Arc<Pixels>>>;

/// An image: its encoded file, its decoded pixels, or both.
///
/// When `encoded` is present it is the file as it stands, metadata included. When it is absent
/// the pixels changed and the image is encoded again where it leaves the pipeline.
#[derive(Debug, Clone)]
pub struct ImagePayload {
    /// The encoded file.
    pub encoded: Option<Arc<Vec<u8>>>,
    /// The decoded pixels, in stored orientation.
    pub pixels: PixelCell,
    /// The metadata to write into the next encoded file.
    pub metadata: ImageMetadata,
    /// The encoder settings of the last encode, reused when the image is saved in that format.
    pub encode: Option<EncoderSettings>,
    /// Strip metadata settings waiting for the next encoded file. The native engine strips
    /// metadata in encoded files, so an image without one keeps the request until it is encoded.
    pub pending_strip: Vec<StripMetadataSettings>,
}

impl ImagePayload {
    /// A payload for an encoded file.
    pub fn from_file(bytes: Arc<Vec<u8>>, metadata: ImageMetadata) -> Self {
        Self {
            encoded: Some(bytes),
            pixels: Arc::new(OnceLock::new()),
            metadata,
            encode: None,
            pending_strip: Vec::new(),
        }
    }

    /// Whether the metadata changed since the file was encoded (`metadataChanged`). Images
    /// without an encoded file always count as changed.
    pub fn metadata_changed(&self) -> bool {
        self.encoded.is_none()
    }
}

/// A finished file the engine does not edit further: data (JSON, text) or a document (PDF, ICO).
#[derive(Debug, Clone)]
pub struct FilePayload {
    /// The file's bytes.
    pub bytes: Arc<Vec<u8>>,
}

/// What an item holds.
#[derive(Debug, Clone)]
pub enum Payload {
    /// An image.
    Image(ImagePayload),
    /// A data or document file.
    File(FilePayload),
}

/// One unit flowing through a pipeline.
#[derive(Debug, Clone)]
pub struct Item {
    /// Facts about the item.
    pub meta: ItemMeta,
    /// Its contents.
    pub payload: Payload,
}

impl Item {
    /// A data or document item.
    pub fn file(meta: ItemMeta, bytes: Vec<u8>) -> Self {
        Self {
            meta,
            payload: Payload::File(FilePayload {
                bytes: Arc::new(bytes),
            }),
        }
    }

    /// The image payload, for image items.
    pub fn image(&self) -> Option<&ImagePayload> {
        match &self.payload {
            Payload::Image(image) => Some(image),
            Payload::File(_) => None,
        }
    }

    /// Bytes the item holds in memory: its file and its decoded pixels (`memoryBytes`).
    pub fn memory_bytes(&self) -> usize {
        match &self.payload {
            Payload::Image(image) => {
                image.encoded.as_ref().map_or(0, |bytes| bytes.len())
                    + image.pixels.get().map_or(0, |pixels| pixels.byte_len())
            }
            Payload::File(file) => file.bytes.len(),
        }
    }

    /// The item as it waits at a combining node: decoded pixels are dropped when the encoded
    /// file can rebuild them (`storable`).
    #[must_use]
    pub fn storable(&self) -> Self {
        match &self.payload {
            Payload::Image(image) if image.encoded.is_some() && image.pixels.get().is_some() => {
                let mut kept = image.clone();
                kept.pixels = Arc::new(OnceLock::new());
                Self {
                    meta: self.meta.clone(),
                    payload: Payload::Image(kept),
                }
            }
            _ => self.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(orientation: Option<u16>) -> ItemMeta {
        ItemMeta {
            kind: ItemKind::Image,
            format: ItemFormat::Png,
            name: "a.png".to_owned(),
            size: Some(10),
            width: Some(4),
            height: Some(2),
            orientation,
            source: SourceMeta {
                size: 10,
                format: ItemFormat::Png,
                width: Some(4),
                height: Some(2),
            },
        }
    }

    #[test]
    fn display_size_follows_the_orientation() {
        assert_eq!(meta(None).display_size(), (4, 2));
        assert_eq!(meta(Some(6)).display_size(), (2, 4));
    }

    #[test]
    fn metadata_parts_are_listed_in_order() {
        let metadata = ImageMetadata {
            exif: None,
            xmp: Some(Arc::from(&b"x"[..])),
            icc: Some(Arc::from(&b"i"[..])),
        };
        assert_eq!(metadata.parts(), [MetadataPart::Xmp, MetadataPart::Icc]);
        assert!(ImageMetadata::default().is_empty());
    }

    #[test]
    fn storable_items_drop_rebuildable_pixels() {
        let payload = ImagePayload::from_file(Arc::new(vec![1, 2, 3]), ImageMetadata::default());
        let pixels = Pixels::new(1, 1, vec![0, 0, 0, 255]).unwrap();
        assert!(payload.pixels.set(Arc::new(pixels)).is_ok());
        let item = Item {
            meta: meta(None),
            payload: Payload::Image(payload),
        };
        assert_eq!(item.memory_bytes(), 7);
        assert_eq!(item.storable().memory_bytes(), 3);
        assert!(!item.image().unwrap().metadata_changed());
    }
}
