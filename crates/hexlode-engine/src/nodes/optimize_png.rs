//! Optimize PNG: makes PNG files smaller with oxipng without changing their pixels. A file that
//! does not get smaller passes on unchanged.

use std::sync::Arc;

use hexlode_format::catalogue::OptimizePngSettings;
use hexlode_format::catalogue::output::{EncoderSettings, PngSettings};

use crate::codec;
use crate::error::NodeError;
use crate::image::{encode_image, image_of};
use crate::item::{ImagePayload, Item, Payload};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

const LABEL: &str = "Optimize PNG";

/// The Optimize PNG node.
pub struct OptimizePng {
    settings: OptimizePngSettings,
}

impl OptimizePng {
    /// Optimize PNG with its settings.
    pub fn new(settings: OptimizePngSettings) -> Self {
        Self { settings }
    }

    fn encoder(&self) -> EncoderSettings {
        EncoderSettings::Png(PngSettings {
            optimisation_level: self.settings.level,
            interlace: self.settings.interlace,
        })
    }
}

impl Node for OptimizePng {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let image = image_of(&item, LABEL)?;
        let Some(encoded) = &image.encoded else {
            // Changed pixels: encode them at this level, with the item's metadata.
            let mut made = encode_image(&item, image, &self.encoder(), context)?;
            // PNG is lossless, so pixels that were not turned upright still match the file.
            if item.meta.orientation() == 1
                && let Payload::Image(payload) = &mut made.payload
            {
                payload.pixels = image.pixels.clone();
            }
            return Ok(vec![NodeResult::out(made)]);
        };
        let bytes = codec::optimize_png(encoded, self.settings.level, self.settings.interlace)?;
        if bytes.len() >= encoded.len() {
            return Ok(vec![NodeResult::out(item)]);
        }
        let mut meta = item.meta.clone();
        meta.size = Some(bytes.len() as u64);
        Ok(vec![NodeResult::out(Item {
            meta,
            payload: Payload::Image(ImagePayload {
                encoded: Some(Arc::new(bytes)),
                pixels: image.pixels.clone(),
                metadata: image.metadata.clone(),
                encode: Some(self.encoder()),
                pending_strip: Vec::new(),
            }),
        })])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::limits::ItemLimits;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::{encoded_item, halves, pixel_item};
    use hexlode_format::ItemFormat;

    fn node(level: u32) -> OptimizePng {
        OptimizePng::new(OptimizePngSettings {
            level,
            interlace: false,
        })
    }

    fn crc(bytes: &[u8]) -> u32 {
        let mut crc = 0xffff_ffff_u32;
        for byte in bytes {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                crc = if crc & 1 == 1 {
                    0xedb8_8320 ^ (crc >> 1)
                } else {
                    crc >> 1
                };
            }
        }
        !crc
    }

    fn chunk(file: &mut Vec<u8>, name: [u8; 4], data: &[u8]) {
        file.extend_from_slice(&u32::try_from(data.len()).unwrap().to_be_bytes());
        let start = file.len();
        file.extend_from_slice(&name);
        file.extend_from_slice(data);
        let sum = crc(&file[start..]);
        file.extend_from_slice(&sum.to_be_bytes());
    }

    /// A 64 by 64 PNG whose image data is stored without compression.
    fn loose_png() -> Vec<u8> {
        use std::io::Write;
        let pixels = halves(64, 64);
        let mut raw = Vec::new();
        for row in pixels.data.as_chunks::<{ 64 * 4 }>().0 {
            raw.push(0);
            raw.extend_from_slice(row);
        }
        let mut zlib = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::none());
        zlib.write_all(&raw).unwrap();
        let mut header = Vec::new();
        header.extend_from_slice(&64_u32.to_be_bytes());
        header.extend_from_slice(&64_u32.to_be_bytes());
        header.extend_from_slice(&[8, 6, 0, 0, 0]);
        let mut file = b"\x89PNG\r\n\x1a\n".to_vec();
        chunk(&mut file, *b"IHDR", &header);
        chunk(&mut file, *b"IDAT", &zlib.finish().unwrap());
        chunk(&mut file, *b"IEND", &[]);
        file
    }

    #[test]
    fn files_get_smaller_with_the_same_pixels() {
        let original = loose_png();
        assert_eq!(
            codec::decode(&original, &ItemLimits::default()).unwrap(),
            halves(64, 64)
        );
        let item = encoded_item("a.png", &original);
        let (_, item) = only_output(Harness::new().run(&node(2), item, None).unwrap());
        let bytes = item.image().unwrap().encoded.clone().unwrap();
        assert!(
            bytes.len() < original.len(),
            "{} >= {}",
            bytes.len(),
            original.len()
        );
        assert_eq!(item.meta.size, Some(bytes.len() as u64));
        assert_eq!(
            codec::decode(&bytes, &ItemLimits::default()).unwrap(),
            halves(64, 64)
        );
    }

    #[test]
    fn files_that_do_not_shrink_pass_on_unchanged() {
        let first = Harness::new()
            .run(&node(4), encoded_item("a.png", &loose_png()), None)
            .unwrap();
        let optimal = only_output(first)
            .1
            .image()
            .unwrap()
            .encoded
            .clone()
            .unwrap();
        let again = encoded_item("a.png", &optimal);
        let before = again.image().unwrap().encoded.clone().unwrap();
        let (_, same) = only_output(Harness::new().run(&node(4), again, None).unwrap());
        assert!(Arc::ptr_eq(
            same.image().unwrap().encoded.as_ref().unwrap(),
            &before
        ));
    }

    #[test]
    fn interlace_applies_to_files_and_to_changed_pixels() {
        let interlacing = OptimizePng::new(OptimizePngSettings {
            level: 2,
            interlace: true,
        });
        for item in [
            encoded_item("a.png", &loose_png()),
            pixel_item("a.png", 64, 64, 1),
        ] {
            let (_, item) = only_output(Harness::new().run(&interlacing, item, None).unwrap());
            let bytes = item.image().unwrap().encoded.clone().unwrap();
            // The interlace byte of the IHDR chunk.
            assert_eq!(bytes[28], 1);
            assert_eq!(
                codec::decode(&bytes, &ItemLimits::default()).unwrap(),
                halves(64, 64)
            );
        }
    }

    #[test]
    fn changed_pixels_are_encoded_as_png() {
        let (_, item) = only_output(
            Harness::new()
                .run(&node(1), pixel_item("a.png", 6, 4, 1), None)
                .unwrap(),
        );
        assert_eq!(item.meta.format, ItemFormat::Png);
        let image = item.image().unwrap();
        let bytes = image.encoded.as_ref().unwrap();
        assert_eq!(
            codec::decode(bytes, &ItemLimits::default()).unwrap(),
            halves(6, 4)
        );
        assert!(image.pixels.get().is_some());
    }
}
