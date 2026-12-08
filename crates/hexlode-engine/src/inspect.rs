//! Reads a finished file back: its format, size, orientation, metadata and pixels. Conformance
//! cases and tests use it to check what a run delivered.

use hexlode_format::ItemFormat;

use crate::codec;
use crate::error::NodeError;
use crate::exif;
use crate::item::ImageMetadata;
use crate::limits::ItemLimits;
use crate::pixels::Pixels;

/// What a file holds.
#[derive(Debug, Clone)]
pub struct InspectedFile {
    /// Its format.
    pub format: ItemFormat,
    /// Stored width.
    pub width: u32,
    /// Stored height.
    pub height: u32,
    /// The orientation still to apply to its pixels, 1 to 8.
    pub orientation: u16,
    /// Its metadata blocks.
    pub metadata: ImageMetadata,
    /// Its pixels, in stored orientation.
    pub pixels: Pixels,
}

impl InspectedFile {
    /// The pixels turned upright, as a viewer shows them.
    pub fn upright(&self) -> Pixels {
        self.pixels.clone().apply_orientation(self.orientation)
    }

    /// The EXIF orientation tag, 1 when there is none.
    pub fn exif_orientation(&self) -> u16 {
        exif::orientation(self.metadata.exif.as_deref())
    }

    /// Whether the EXIF block holds location data.
    pub fn has_gps(&self) -> bool {
        self.metadata
            .exif
            .as_deref()
            .is_some_and(exif::has_gps)
    }

    /// The EXIF copyright notice.
    pub fn copyright(&self) -> Option<String> {
        self.metadata
            .exif
            .as_deref()
            .and_then(|block| exif::text_tag(block, exif::COPYRIGHT_TAG))
    }

    /// The EXIF artist.
    pub fn artist(&self) -> Option<String> {
        self.metadata
            .exif
            .as_deref()
            .and_then(|block| exif::text_tag(block, exif::ARTIST_TAG))
    }
}

/// Decodes a file and reads its metadata.
pub fn inspect_file(bytes: &[u8], limits: &ItemLimits) -> Result<InspectedFile, NodeError> {
    let probe = codec::probe(bytes)?;
    let pixels = codec::decode(bytes, limits)?;
    Ok(InspectedFile {
        format: probe.format,
        width: pixels.width,
        height: pixels.height,
        orientation: probe.orientation,
        metadata: codec::read_metadata(bytes),
        pixels,
    })
}
