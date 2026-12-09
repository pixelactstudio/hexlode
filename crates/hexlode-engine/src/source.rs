//! Source items: the files a run starts from. A source is checked when it is made, reading only
//! its header, and loaded in full when the first node needs it.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::codec;
use crate::error::{NodeError, codes};
use crate::exif;
use crate::item::{ImagePayload, Item, ItemMeta, Payload, SourceMeta};
use crate::limits::{HEADER_READ_BYTES, ItemLimits};

#[derive(Debug, Clone)]
enum Origin {
    Path(PathBuf),
    Bytes(Arc<Vec<u8>>),
}

/// A file a run starts from, checked but not yet loaded (`SourceItem`).
#[derive(Debug, Clone)]
pub struct SourceItem {
    meta: ItemMeta,
    origin: Origin,
}

fn too_large(limits: &ItemLimits) -> NodeError {
    NodeError::new(
        codes::FILE_TOO_LARGE,
        format!(
            "Choose an image smaller than {} MB.",
            limits.max_input_bytes / 1024 / 1024
        ),
    )
}

fn unsupported() -> NodeError {
    NodeError::new(
        codes::UNSUPPORTED_FORMAT,
        "Choose a JPEG, PNG, WebP, AVIF, JPEG XL, QOI or HEIC image.",
    )
}

fn read_failed(path: &Path, error: &std::io::Error) -> NodeError {
    NodeError::new(
        codes::READ_FAILED,
        format!("Could not read {}: {error}", path.display()),
    )
}

/// Reads at most `limit` bytes of a file.
fn read_prefix(path: &Path, limit: u64) -> Result<Vec<u8>, NodeError> {
    let file = File::open(path).map_err(|error| read_failed(path, &error))?;
    let mut bytes = Vec::new();
    file.take(limit)
        .read_to_end(&mut bytes)
        .map_err(|error| read_failed(path, &error))?;
    Ok(bytes)
}

fn meta_for(
    name: &str,
    size: u64,
    header: &[u8],
    limits: &ItemLimits,
) -> Result<ItemMeta, NodeError> {
    let probe = codec::probe(header).map_err(|error| {
        if error.code == codes::UNSUPPORTED_FORMAT {
            unsupported()
        } else {
            error
        }
    })?;
    if !limits.allows_size(probe.width, probe.height) {
        return Err(NodeError::new(
            codes::INVALID_DIMENSIONS,
            "The image dimensions are too large to process safely on this device.",
        ));
    }
    if !codec::can_decode(probe.format) {
        return Err(NodeError::new(
            codes::UNSUPPORTED_FORMAT,
            format!(
                "This build of Hexlode cannot read {} images.",
                probe.format.label()
            ),
        ));
    }
    Ok(ItemMeta {
        kind: probe.format.kind(),
        format: probe.format,
        name: name.to_owned(),
        size: Some(size),
        width: Some(probe.width),
        height: Some(probe.height),
        orientation: Some(probe.orientation),
        source: SourceMeta {
            size,
            format: probe.format,
            width: Some(probe.width),
            height: Some(probe.height),
        },
    })
}

impl SourceItem {
    /// Checks a file on disk, reading its header. `name` is the relative path the item keeps,
    /// such as `trip/beach.jpg`.
    pub fn from_path(path: &Path, name: &str, limits: &ItemLimits) -> Result<Self, NodeError> {
        let size = std::fs::metadata(path)
            .map_err(|error| read_failed(path, &error))?
            .len();
        if size > limits.max_input_bytes {
            return Err(too_large(limits));
        }
        let header = read_prefix(path, HEADER_READ_BYTES as u64)?;
        let meta = match meta_for(name, size, &header, limits) {
            Ok(meta) => meta,
            // Some JPEGs keep large thumbnails before the frame header, so read the whole file.
            Err(error)
                if size > HEADER_READ_BYTES as u64 && error.code != codes::INVALID_DIMENSIONS =>
            {
                let whole = read_prefix(path, limits.max_input_bytes)?;
                meta_for(name, size, &whole, limits)?
            }
            Err(error) => return Err(error),
        };
        Ok(Self {
            meta,
            origin: Origin::Path(path.to_path_buf()),
        })
    }

    /// Checks a file held in memory.
    pub fn from_bytes(bytes: Vec<u8>, name: &str, limits: &ItemLimits) -> Result<Self, NodeError> {
        let size = bytes.len() as u64;
        if size > limits.max_input_bytes {
            return Err(too_large(limits));
        }
        Ok(Self {
            meta: meta_for(name, size, &bytes, limits)?,
            origin: Origin::Bytes(Arc::new(bytes)),
        })
    }

    /// What the header said about the file.
    pub fn meta(&self) -> &ItemMeta {
        &self.meta
    }

    /// The item's relative path.
    pub fn name(&self) -> &str {
        &self.meta.name
    }

    /// Bytes of RGBA pixels the image decodes to.
    pub fn decoded_bytes(&self) -> u64 {
        u64::from(self.meta.width.unwrap_or(0)) * u64::from(self.meta.height.unwrap_or(0)) * 4
    }

    /// Reads the whole file and builds the item (`loadImageItem`).
    pub(crate) fn load(&self, limits: &ItemLimits) -> Result<Item, NodeError> {
        let bytes = match &self.origin {
            Origin::Bytes(bytes) => bytes.clone(),
            Origin::Path(path) => {
                let bytes = read_prefix(path, limits.max_input_bytes.saturating_add(1))?;
                if bytes.len() as u64 > limits.max_input_bytes {
                    return Err(too_large(limits));
                }
                Arc::new(bytes)
            }
        };
        let mut metadata = codec::read_metadata(&bytes);
        // Decoders that turn the pixels themselves report orientation 1; the EXIF tag must agree,
        // or the image would be turned twice when it is written again.
        if self.meta.orientation() == 1 {
            let turned = metadata
                .exif
                .as_ref()
                .filter(|block| exif::orientation(Some(&block[..])) != 1)
                .map(|block| Arc::from(exif::set_orientation(block, 1)));
            if turned.is_some() {
                metadata.exif = turned;
            }
        }
        let mut meta = self.meta.clone();
        meta.size = Some(bytes.len() as u64);
        Ok(Item {
            meta,
            payload: Payload::Image(ImagePayload::from_file(bytes, metadata)),
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    //! Items for unit tests, built from pixels so they need no codecs.

    use std::sync::OnceLock;

    use hexlode_format::{ItemFormat, ItemKind};

    use super::*;
    use crate::item::ImageMetadata;
    use crate::pixels::Pixels;

    /// Pixels whose left half is red and right half blue.
    pub(crate) fn halves(width: u32, height: u32) -> Pixels {
        let mut data = Vec::with_capacity(width as usize * height as usize * 4);
        for _ in 0..height {
            for x in 0..width {
                let colour: [u8; 4] = if x < width / 2 {
                    [255, 0, 0, 255]
                } else {
                    [0, 0, 255, 255]
                };
                data.extend_from_slice(&colour);
            }
        }
        Pixels::new(width, height, data).unwrap()
    }

    fn meta(name: &str, format: ItemFormat, width: u32, height: u32, orientation: u16) -> ItemMeta {
        ItemMeta {
            kind: ItemKind::Image,
            format,
            name: name.to_owned(),
            size: None,
            width: Some(width),
            height: Some(height),
            orientation: Some(orientation),
            source: SourceMeta {
                size: 1,
                format,
                width: Some(width),
                height: Some(height),
            },
        }
    }

    /// A PNG item with pixels only: left half red, right half blue.
    pub(crate) fn pixel_item(name: &str, width: u32, height: u32, orientation: u16) -> Item {
        let cell = OnceLock::new();
        let _ = cell.set(Arc::new(halves(width, height)));
        Item {
            meta: meta(name, ItemFormat::Png, width, height, orientation),
            payload: Payload::Image(ImagePayload {
                encoded: None,
                pixels: Arc::new(cell),
                metadata: ImageMetadata::default(),
                encode: None,
                pending_strip: Vec::new(),
            }),
        }
    }

    /// A 4 by 2 PNG item with pixels only.
    pub(crate) fn png_item() -> Item {
        pixel_item("a.png", 4, 2, 1)
    }

    /// A 4 by 4 PNG item whose top half is transparent.
    pub(crate) fn alpha_item() -> Item {
        let item = pixel_item("alpha.png", 4, 4, 1);
        let mut pixels = halves(4, 4);
        for pixel in pixels.data.as_chunks_mut::<4>().0.iter_mut().take(8) {
            pixel[3] = 0;
        }
        let cell = OnceLock::new();
        let _ = cell.set(Arc::new(pixels));
        let Payload::Image(mut image) = item.payload else {
            unreachable!()
        };
        image.pixels = Arc::new(cell);
        Item {
            meta: item.meta,
            payload: Payload::Image(image),
        }
    }

    /// A PNG item with an encoded file that is never decoded.
    pub(crate) fn encoded_item(name: &str, bytes: &[u8]) -> Item {
        let mut meta = meta(name, ItemFormat::Png, 4, 4, 1);
        meta.size = Some(bytes.len() as u64);
        Item {
            meta,
            payload: Payload::Image(ImagePayload::from_file(
                Arc::new(bytes.to_vec()),
                ImageMetadata::default(),
            )),
        }
    }

    #[test]
    fn files_that_are_not_images_are_refused() {
        let error =
            SourceItem::from_bytes(b"hello".to_vec(), "a.txt", &ItemLimits::default()).unwrap_err();
        assert_eq!(error.code, codes::UNSUPPORTED_FORMAT);
    }

    #[test]
    fn large_files_are_refused_before_reading() {
        let limits = ItemLimits {
            max_input_bytes: 4,
            ..ItemLimits::default()
        };
        let error = SourceItem::from_bytes(vec![0; 5], "a.png", &limits).unwrap_err();
        assert_eq!(error.code, codes::FILE_TOO_LARGE);
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("big.png");
        std::fs::write(&path, [0; 5]).unwrap();
        let error = SourceItem::from_path(&path, "big.png", &limits).unwrap_err();
        assert_eq!(error.code, codes::FILE_TOO_LARGE);
    }

    #[test]
    fn missing_files_cannot_be_read() {
        let error = SourceItem::from_path(
            Path::new("/nonexistent/a.png"),
            "a.png",
            &ItemLimits::default(),
        )
        .unwrap_err();
        assert_eq!(error.code, codes::READ_FAILED);
    }

    #[test]
    fn test_items_are_well_formed() {
        let item = alpha_item();
        assert!(
            item.image()
                .unwrap()
                .pixels
                .get()
                .unwrap()
                .has_transparency()
        );
        assert_eq!(png_item().meta.width, Some(4));
        assert_eq!(encoded_item("a.png", b"abc").memory_bytes(), 3);
    }
}
