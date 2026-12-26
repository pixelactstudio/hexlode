//! Image item helpers shared by nodes, as `images/image-item.ts` defines them: decoding on first
//! use, replacing pixels, encoding with metadata, and turning an item into the file to save.

use std::sync::{Arc, OnceLock};

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::StripMode;
use hexlode_format::catalogue::output::{EncoderSettings, PngSettings};

use crate::codec;
use crate::compose::{WHITE, flatten};
use crate::error::{NodeError, codes};
use crate::exif;
use crate::item::{ImageMetadata, ImagePayload, Item, MetadataPart, Payload};
use crate::node::NodeContext;
use crate::pixels::Pixels;

/// Warning code: a HEIC image was saved as PNG.
pub const HEIC_SAVED_AS_PNG: &str = "heic_saved_as_png";
/// Warning code: a HEIC image was saved as JPEG.
pub const HEIC_SAVED_AS_JPEG: &str = "heic_saved_as_jpeg";
/// Warning code: the format could not hold some metadata.
pub const METADATA_DROPPED: &str = "metadata_dropped";

/// The image payload of an item, or an error naming the node.
pub(crate) fn image_of<'a>(item: &'a Item, label: &str) -> Result<&'a ImagePayload, NodeError> {
    item.image().ok_or_else(|| NodeError::wrong_item(label))
}

/// The stored pixels, decoded on first use and shared with every item made from the same file.
pub(crate) fn pixels_of(
    image: &ImagePayload,
    context: &NodeContext<'_>,
) -> Result<Arc<Pixels>, NodeError> {
    if let Some(pixels) = image.pixels.get() {
        return Ok(pixels.clone());
    }
    let Some(encoded) = &image.encoded else {
        return Err(NodeError::new(codes::DAMAGED, "The image has no data."));
    };
    let pixels = Arc::new(codec::decode(encoded, context.limits())?);
    Ok(image.pixels.get_or_init(|| pixels).clone())
}

/// The format an image is written in when it keeps its own: HEIC becomes PNG when it has
/// transparency, JPEG otherwise (`keptFormat`).
pub(crate) fn kept_format(format: ItemFormat, pixels: &Pixels) -> ItemFormat {
    if format != ItemFormat::Heic {
        return format;
    }
    if pixels.has_transparency() {
        ItemFormat::Png
    } else {
        ItemFormat::Jpeg
    }
}

/// Settings for an image that keeps its format and that no node encoded. PNG gets oxipng's fastest
/// level, since nobody asked to optimise it (`KEPT_PNG`).
fn kept_settings(format: ItemFormat) -> Option<EncoderSettings> {
    if format == ItemFormat::Png {
        return Some(EncoderSettings::Png(PngSettings {
            optimisation_level: 0,
            interlace: false,
        }));
    }
    EncoderSettings::default_for(format)
}

/// Warns that a HEIC image was written in another format (`keptFormatWarning`).
pub(crate) fn warn_kept_format(context: &NodeContext<'_>, format: ItemFormat) {
    if format == ItemFormat::Png {
        context.warn(
            HEIC_SAVED_AS_PNG,
            "Hexlode does not write HEIC, so it saved a PNG instead, to keep transparency.",
        );
    } else {
        context.warn(
            HEIC_SAVED_AS_JPEG,
            "Hexlode does not write HEIC, so it saved a JPEG instead.",
        );
    }
}

/// `trip/photo.heic` in PNG becomes `trip/photo.png` (`replaceExtension`).
pub(crate) fn replace_extension(name: &str, format: ItemFormat) -> String {
    let slash = name.rfind('/');
    let stem = match name.rfind('.') {
        Some(dot) if slash.is_none_or(|slash| dot > slash) => &name[..dot],
        _ => name,
    };
    format!("{stem}.{}", format.extension())
}

/// The item with new stored pixels: its encoded file is gone, so it is encoded again where it
/// leaves the pipeline (`withPixels`).
pub(crate) fn with_pixels(item: &Item, image: &ImagePayload, pixels: Pixels) -> Item {
    let mut meta = item.meta.clone();
    meta.width = Some(pixels.width);
    meta.height = Some(pixels.height);
    meta.size = None;
    let cell = OnceLock::new();
    let _ = cell.set(Arc::new(pixels));
    Item {
        meta,
        payload: Payload::Image(ImagePayload {
            encoded: None,
            pixels: Arc::new(cell),
            metadata: image.metadata.clone(),
            encode: image.encode.clone(),
            pending_strip: image.pending_strip.clone(),
        }),
    }
}

/// Like [`with_pixels`], for pixels turned upright: the orientation tag becomes 1, in the meta
/// and in the EXIF block (`withUprightPixels`).
pub(crate) fn with_upright_pixels(item: &Item, image: &ImagePayload, pixels: Pixels) -> Item {
    let orientation = item.meta.orientation();
    let mut result = with_pixels(item, image, pixels);
    result.meta.orientation = Some(1);
    if orientation != 1
        && let Payload::Image(payload) = &mut result.payload
    {
        payload.metadata = upright_metadata(&payload.metadata);
    }
    result
}

/// The metadata with its EXIF orientation tag set to 1.
fn upright_metadata(metadata: &ImageMetadata) -> ImageMetadata {
    ImageMetadata {
        exif: metadata
            .exif
            .as_ref()
            .map(|exif| Arc::from(exif::set_orientation(exif, 1))),
        ..metadata.clone()
    }
}

/// The parts a pending strip would remove entirely, which the file need not hold.
fn stripped_parts(image: &ImagePayload, orientation: u16) -> Vec<MetadataPart> {
    let mut parts = Vec::new();
    for strip in &image.pending_strip {
        if strip.mode == StripMode::All {
            parts.push(MetadataPart::Xmp);
            if orientation == 1 {
                parts.push(MetadataPart::Exif);
            }
        }
        if !strip.keep_colour_profile {
            parts.push(MetadataPart::Icc);
        }
    }
    parts
}

pub(crate) fn warn_dropped(
    context: &NodeContext<'_>,
    format: ItemFormat,
    dropped: &[MetadataPart],
) {
    if dropped.is_empty() {
        return;
    }
    let names: Vec<&str> = dropped.iter().map(|part| part.name()).collect();
    context.warn(
        METADATA_DROPPED,
        format!("{} cannot keep {}.", format.label(), names.join(" or ")),
    );
}

/// Encodes the item's pixels and writes its metadata into the new file (`encodeImage`). New
/// pixels are always stored upright with the orientation tag reset to 1, and JPEG, which has no
/// transparency, gets it filled with white. Strip metadata requests waiting on the item are
/// applied to the new file.
pub(crate) fn encode_image(
    item: &Item,
    image: &ImagePayload,
    settings: &EncoderSettings,
    context: &NodeContext<'_>,
) -> Result<Item, NodeError> {
    let format = settings.format();
    let orientation = item.meta.orientation();
    let turn = orientation != 1;
    let stored = pixels_of(image, context)?;
    let upright;
    let mut pixels: &Pixels = if turn {
        upright = stored.as_ref().clone().apply_orientation(orientation);
        &upright
    } else {
        &stored
    };
    let flat;
    if format == ItemFormat::Jpeg && pixels.has_transparency() {
        flat = flatten(pixels, WHITE);
        pixels = &flat;
    }
    let mut metadata = if turn {
        upright_metadata(&image.metadata)
    } else {
        image.metadata.clone()
    };
    // A CMYK file decodes to RGB pixels, which its CMYK profile cannot describe.
    if metadata
        .icc
        .as_ref()
        .is_some_and(|icc| icc.get(16..20) == Some(b"CMYK".as_slice()))
    {
        metadata.icc = None;
    }
    let codec::Encoded { mut bytes, dropped } = codec::encode(pixels, settings, &metadata)?;
    // Parts a waiting Strip metadata removes anyway are not reported as dropped.
    let stripped = stripped_parts(image, orientation);
    let dropped: Vec<MetadataPart> = dropped
        .into_iter()
        .filter(|part| !stripped.contains(part))
        .collect();
    warn_dropped(context, format, &dropped);
    if !image.pending_strip.is_empty() {
        for strip in &image.pending_strip {
            bytes = codec::strip(&bytes, strip)?;
        }
        metadata = codec::read_metadata(&bytes);
    }
    let mut meta = item.meta.clone();
    meta.format = format;
    meta.name = replace_extension(&item.meta.name, format);
    meta.size = Some(bytes.len() as u64);
    meta.width = Some(pixels.width);
    meta.height = Some(pixels.height);
    if turn {
        meta.orientation = Some(1);
    }
    Ok(Item {
        meta,
        payload: Payload::Image(ImagePayload {
            encoded: Some(Arc::new(bytes)),
            pixels: Arc::new(OnceLock::new()),
            metadata,
            encode: Some(settings.clone()),
            pending_strip: Vec::new(),
        }),
    })
}

/// The item as the file to save: its encoded file, or its pixels encoded in its own format
/// (`fileOf`). The item keeps its name, and its pixels unless the file shows them differently,
/// turned upright or filled with white; a HEIC image takes the name of the format it became.
pub(crate) fn file_of(
    item: &Item,
    image: &ImagePayload,
    context: &NodeContext<'_>,
) -> Result<Item, NodeError> {
    if image.encoded.is_some() {
        return Ok(item.clone());
    }
    let format = item.meta.format;
    let kept = kept_format(format, &*pixels_of(image, context)?);
    if kept != format {
        warn_kept_format(context, kept);
    }
    let settings = match &image.encode {
        Some(encode) if encode.format() == kept => encode.clone(),
        _ => kept_settings(kept).ok_or_else(|| {
            NodeError::new(
                codes::UNSUPPORTED_FORMAT,
                format!("Hexlode cannot write {}.", kept.label()),
            )
        })?,
    };
    let file = encode_image(item, image, &settings, context)?;
    let redrawn = file.meta.orientation != item.meta.orientation
        || (kept == ItemFormat::Jpeg && pixels_of(image, context)?.has_transparency());
    let Payload::Image(encoded) = file.payload else {
        return Err(NodeError::wrong_item("Output"));
    };
    let mut meta = file.meta;
    if kept == format {
        meta.name.clone_from(&item.meta.name);
    }
    Ok(Item {
        meta,
        payload: Payload::Image(ImagePayload {
            encoded: encoded.encoded,
            pixels: if redrawn {
                Arc::new(OnceLock::new())
            } else {
                image.pixels.clone()
            },
            metadata: encoded.metadata,
            encode: image.encode.clone(),
            pending_strip: Vec::new(),
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extensions_follow_the_format() {
        assert_eq!(
            replace_extension("trip/photo.heic", ItemFormat::Png),
            "trip/photo.png"
        );
        assert_eq!(replace_extension("photo", ItemFormat::Jpeg), "photo.jpg");
        assert_eq!(
            replace_extension("trip.v2/photo", ItemFormat::Webp),
            "trip.v2/photo.webp"
        );
    }

    #[test]
    fn a_kept_png_is_written_at_the_fastest_level() {
        let Some(EncoderSettings::Png(png)) = kept_settings(ItemFormat::Png) else {
            panic!("PNG has settings");
        };
        assert_eq!(png.optimisation_level, 0);
        assert_eq!(
            kept_settings(ItemFormat::Jpeg),
            EncoderSettings::default_for(ItemFormat::Jpeg)
        );
    }

    #[test]
    fn heic_keeps_transparency_as_png() {
        let opaque = Pixels::new(1, 1, vec![0, 0, 0, 255]).unwrap();
        let clear = Pixels::new(1, 1, vec![0, 0, 0, 0]).unwrap();
        assert_eq!(kept_format(ItemFormat::Heic, &opaque), ItemFormat::Jpeg);
        assert_eq!(kept_format(ItemFormat::Heic, &clear), ItemFormat::Png);
        assert_eq!(kept_format(ItemFormat::Webp, &clear), ItemFormat::Webp);
    }
}
