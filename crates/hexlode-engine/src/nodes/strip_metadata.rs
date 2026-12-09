//! Strip metadata: removes all metadata, only location data, or everything except copyright. A
//! camera orientation tag other than 1 is kept, so stripped photos still display upright.

use std::sync::Arc;

use hexlode_format::catalogue::StripMetadataSettings;

use crate::codec;
use crate::error::NodeError;
use crate::exif;
use crate::image::image_of;
use crate::item::{ImagePayload, Item, Payload};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Strip metadata node.
///
/// An image with an encoded file is stripped at once. An image whose pixels changed has no file
/// yet, so the request waits on the item and is applied to the file it is encoded into.
pub struct StripMetadata {
    settings: StripMetadataSettings,
}

impl StripMetadata {
    /// Strip metadata with its settings.
    pub fn new(settings: StripMetadataSettings) -> Self {
        Self { settings }
    }
}

impl Node for StripMetadata {
    fn run(
        &self,
        input: NodeInput<'_>,
        _context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Strip metadata"));
        };
        let image = image_of(&item, "Strip metadata")?;
        let Some(encoded) = &image.encoded else {
            let mut waiting = image.clone();
            waiting.pending_strip.push(self.settings.clone());
            return Ok(vec![NodeResult::out(Item {
                meta: item.meta.clone(),
                payload: Payload::Image(waiting),
            })]);
        };
        let bytes = codec::strip(encoded, &self.settings)?;
        let metadata = codec::read_metadata(&bytes);
        let mut meta = item.meta.clone();
        meta.size = Some(bytes.len() as u64);
        meta.orientation = Some(exif::orientation(metadata.exif.as_deref()));
        Ok(vec![NodeResult::out(Item {
            meta,
            payload: Payload::Image(ImagePayload {
                encoded: Some(Arc::new(bytes)),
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
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;
    use hexlode_format::catalogue::StripMode;

    #[test]
    fn images_without_a_file_keep_the_request() {
        let node = StripMetadata::new(StripMetadataSettings {
            mode: StripMode::Location,
            keep_colour_profile: true,
        });
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 4, 4, 6), None)
                .unwrap(),
        );
        let image = item.image().unwrap();
        assert_eq!(image.pending_strip.len(), 1);
        assert_eq!(image.pending_strip[0].mode, StripMode::Location);
        assert_eq!(item.meta.orientation, Some(6));
    }
}
