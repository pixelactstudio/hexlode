//! Set copyright / author: writes the artist and copyright fields of the EXIF block. Empty fields
//! leave the file's values as they are.

use std::sync::Arc;

use hexlode_format::catalogue::SetCopyrightSettings;

use crate::codec;
use crate::error::NodeError;
use crate::image::{image_of, warn_dropped};
use crate::item::{ImagePayload, Item, Payload};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

const LABEL: &str = "Set copyright / author";

/// The Set copyright / author node.
///
/// An image with an encoded file has its container rewritten at once, without re-encoding, like
/// Strip metadata. An image whose pixels changed keeps the new fields until it is encoded.
pub struct SetCopyright {
    settings: SetCopyrightSettings,
}

impl SetCopyright {
    /// Set copyright / author with its settings.
    pub fn new(settings: SetCopyrightSettings) -> Self {
        Self { settings }
    }
}

impl Node for SetCopyright {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let image = image_of(&item, LABEL)?;
        let artist = self.settings.artist.trim();
        let copyright = self.settings.copyright.trim();
        if artist.is_empty() && copyright.is_empty() {
            return Ok(vec![NodeResult::out(item)]);
        }
        let metadata = codec::with_copyright(&image.metadata, artist, copyright)?;
        let Some(encoded) = &image.encoded else {
            let mut changed = image.clone();
            changed.metadata = metadata;
            return Ok(vec![NodeResult::out(Item {
                meta: item.meta.clone(),
                payload: Payload::Image(changed),
            })]);
        };
        let written = codec::write_metadata(encoded, &metadata)?;
        warn_dropped(context, item.meta.format, &written.dropped);
        let mut meta = item.meta.clone();
        meta.size = Some(written.bytes.len() as u64);
        let metadata = codec::read_metadata(&written.bytes);
        Ok(vec![NodeResult::out(Item {
            meta,
            payload: Payload::Image(ImagePayload {
                encoded: Some(Arc::new(written.bytes)),
                pixels: image.pixels.clone(),
                metadata,
                encode: image.encode.clone(),
                pending_strip: Vec::new(),
            }),
        })])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::exif;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    fn node(artist: &str, copyright: &str) -> SetCopyright {
        SetCopyright::new(SetCopyrightSettings {
            artist: artist.to_owned(),
            copyright: copyright.to_owned(),
        })
    }

    fn text(item: &Item, tag: u16) -> Option<String> {
        let image = item.image().unwrap();
        exif::text_tag(image.metadata.exif.as_deref()?, tag)
    }

    #[test]
    fn empty_fields_pass_the_item_on() {
        let (_, item) = only_output(
            Harness::new()
                .run(&node("  ", ""), pixel_item("a.png", 4, 4, 1), None)
                .unwrap(),
        );
        assert!(item.image().unwrap().metadata.exif.is_none());
    }

    #[test]
    fn images_without_a_file_carry_the_fields() {
        let harness = Harness::new();
        let (_, item) = only_output(
            harness
                .run(
                    &node(" Ada ", "(c) Ada"),
                    pixel_item("a.png", 4, 4, 1),
                    None,
                )
                .unwrap(),
        );
        assert_eq!(text(&item, exif::ARTIST_TAG).as_deref(), Some("Ada"));
        assert_eq!(text(&item, exif::COPYRIGHT_TAG).as_deref(), Some("(c) Ada"));
        assert!(item.image().unwrap().encoded.is_none());
    }

    #[test]
    fn encoded_files_are_rewritten_without_re_encoding() {
        let harness = Harness::new();
        // Encode the test image as a PNG first, through Output's path.
        let pixels = crate::source::tests::halves(8, 4);
        let png = codec::encode(
            &pixels,
            &hexlode_format::catalogue::output::EncoderSettings::default_for(
                hexlode_format::ItemFormat::Png,
            )
            .unwrap(),
            &crate::item::ImageMetadata::default(),
        )
        .unwrap()
        .bytes;
        let item = crate::source::tests::encoded_item("a.png", &png);
        let (_, item) = only_output(harness.run(&node("", "(c) Ada"), item, None).unwrap());
        let image = item.image().unwrap();
        let bytes = image.encoded.as_ref().unwrap();
        assert_eq!(item.meta.size, Some(bytes.len() as u64));
        let written = codec::read_metadata(bytes);
        assert_eq!(
            exif::text_tag(written.exif.as_deref().unwrap(), exif::COPYRIGHT_TAG).as_deref(),
            Some("(c) Ada")
        );
        assert_eq!(
            codec::decode(bytes, &crate::limits::ItemLimits::default()).unwrap(),
            pixels
        );
        assert_eq!(harness.warnings(), [] as [String; 0]);
    }
}
