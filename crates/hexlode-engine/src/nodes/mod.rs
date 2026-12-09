//! The nodes the native engine implements. Each module mirrors its definition in
//! `packages/core/src/nodes/definitions/`.
//!
//! To add a node: write a module with a type that implements [`Node`](crate::node::Node), match
//! its [`NodeSettings`] variant in a factory, register the factory below, add the node to
//! `packages/conformance/support.json` as native, and add a conformance case that uses it.

mod best_format;
mod compress_to_size;
mod contact_sheet;
mod convert;
mod crop;
mod deduplicate;
mod favicon;
mod files;
mod filter;
mod images_to_pdf;
mod optimize_png;
mod output;
mod placeholder;
mod rename;
mod resize;
mod responsive_set;
mod rotate;
mod set_copyright;
mod strip_metadata;
mod text_watermark;

mod adjust;
mod auto_trim;
mod background;
mod border;
mod filters;
mod image_watermark;
mod pad;
mod palette;
mod passthrough;
mod pixel_art;
mod sharpen_blur;
mod split;

use hexlode_format::NodeSettings;

use crate::node::Node;
use crate::registry::Registry;

pub use best_format::BestFormat;
pub use compress_to_size::CompressToSize;
pub use contact_sheet::ContactSheet;
pub use convert::Convert;
pub use crop::{Crop, plan_crop};
pub use deduplicate::Deduplicate;
pub use favicon::Favicon;
pub use files::Files;
pub use filter::{ELSE_PORT, Filter};
pub use images_to_pdf::ImagesToPdf;
pub use optimize_png::OptimizePng;
pub use output::Output;
pub use placeholder::Placeholder;
pub use rename::{Rename, render_name};
pub use resize::{CropArea, Resize, ResizePlan, plan_resize, plan_stored_resize};
pub use responsive_set::ResponsiveSet;
pub use rotate::Rotate;
pub use set_copyright::SetCopyright;
pub use strip_metadata::StripMetadata;
pub use text_watermark::TextWatermark;

pub use adjust::Adjust;
pub use auto_trim::AutoTrim;
pub use background::Background;
pub use border::Border;
pub use filters::Filters;
pub use image_watermark::{ImageWatermark, NO_LOGO};
pub use pad::{Pad, PadPlan, plan_pad};
pub use palette::{Palette, name_with_ending};
pub use passthrough::{Compare, Inspect};
pub use pixel_art::PixelArt;
pub use sharpen_blur::SharpenBlur;
pub use split::{Split, Tile, name_with_suffix, plan_tiles};

fn boxed(node: impl Node + 'static) -> Box<dyn Node> {
    Box::new(node)
}

/// Registers every built-in node.
pub(crate) fn register(registry: &mut Registry) {
    registry.register("files", |settings| match settings {
        NodeSettings::Files(_) => Some(boxed(Files)),
        _ => None,
    });
    registry.register("filter", |settings| match settings {
        NodeSettings::Filter(settings) => Some(boxed(Filter::new(settings.clone()))),
        _ => None,
    });
    registry.register("resize", |settings| match settings {
        NodeSettings::Resize(settings) => Some(boxed(Resize::new(settings.clone()))),
        _ => None,
    });
    registry.register("crop", |settings| match settings {
        NodeSettings::Crop(settings) => Some(boxed(Crop::new(settings.clone()))),
        _ => None,
    });
    registry.register("rotate", |settings| match settings {
        NodeSettings::Rotate(settings) => Some(boxed(Rotate::new(settings.clone()))),
        _ => None,
    });
    registry.register("strip-metadata", |settings| match settings {
        NodeSettings::StripMetadata(settings) => Some(boxed(StripMetadata::new(settings.clone()))),
        _ => None,
    });
    registry.register("convert", |settings| match settings {
        NodeSettings::Convert(settings) => Some(boxed(Convert::new(settings.clone()))),
        _ => None,
    });
    registry.register("rename", |settings| match settings {
        NodeSettings::Rename(settings) => Some(boxed(Rename::new(settings.clone()))),
        _ => None,
    });
    registry.register("output", |settings| match settings {
        NodeSettings::Output(_) => Some(boxed(Output)),
        _ => None,
    });
    register_pixel_nodes(registry);
    register_output_nodes(registry);
}

/// Registers the nodes that report on items or change their pixels in place: Inspect, Compare,
/// Auto-trim, Pad / Extend, Pixel-art upscale, Split / Tile, Adjust, Filters, Sharpen / Blur,
/// Background, Image watermark, Border / Rounded corners and Palette.
fn register_pixel_nodes(registry: &mut Registry) {
    registry.register("inspect", |settings| match settings {
        NodeSettings::Inspect(_) => Some(boxed(Inspect)),
        _ => None,
    });
    registry.register("compare", |settings| match settings {
        NodeSettings::Compare(_) => Some(boxed(Compare)),
        _ => None,
    });
    registry.register("auto-trim", |settings| match settings {
        NodeSettings::AutoTrim(settings) => Some(boxed(AutoTrim::new(settings.clone()))),
        _ => None,
    });
    registry.register("pad", |settings| match settings {
        NodeSettings::Pad(settings) => Some(boxed(Pad::new(settings.clone()))),
        _ => None,
    });
    registry.register("pixel-art", |settings| match settings {
        NodeSettings::PixelArt(settings) => Some(boxed(PixelArt::new(settings.clone()))),
        _ => None,
    });
    registry.register("split", |settings| match settings {
        NodeSettings::Split(settings) => Some(boxed(Split::new(settings.clone()))),
        _ => None,
    });
    registry.register("adjust", |settings| match settings {
        NodeSettings::Adjust(settings) => Some(boxed(Adjust::new(settings.clone()))),
        _ => None,
    });
    registry.register("filters", |settings| match settings {
        NodeSettings::Filters(settings) => Some(boxed(Filters::new(settings.clone()))),
        _ => None,
    });
    registry.register("sharpen-blur", |settings| match settings {
        NodeSettings::SharpenBlur(settings) => Some(boxed(SharpenBlur::new(settings.clone()))),
        _ => None,
    });
    registry.register("background", |settings| match settings {
        NodeSettings::Background(settings) => Some(boxed(Background::new(settings.clone()))),
        _ => None,
    });
    registry.register("image-watermark", |settings| match settings {
        NodeSettings::ImageWatermark(settings) => {
            Some(boxed(ImageWatermark::new(settings.clone())))
        }
        _ => None,
    });
    registry.register("border", |settings| match settings {
        NodeSettings::Border(settings) => Some(boxed(Border::new(settings.clone()))),
        _ => None,
    });
    registry.register("palette", |settings| match settings {
        NodeSettings::Palette(settings) => Some(boxed(Palette::new(settings.clone()))),
        _ => None,
    });
}

/// Registers the nodes that encode, combine, or write documents, data and text: Compress to size,
/// Optimize PNG, Deduplicate, Text watermark, Set copyright, Best format, Responsive set, Favicon,
/// Placeholder, Contact sheet and Images to PDF.
fn register_output_nodes(registry: &mut Registry) {
    registry.register("compress-to-size", |settings| match settings {
        NodeSettings::CompressToSize(settings) => {
            Some(boxed(CompressToSize::new(settings.clone())))
        }
        _ => None,
    });
    registry.register("optimize-png", |settings| match settings {
        NodeSettings::OptimizePng(settings) => Some(boxed(OptimizePng::new(settings.clone()))),
        _ => None,
    });
    registry.register("deduplicate", |settings| match settings {
        NodeSettings::Deduplicate(settings) => Some(boxed(Deduplicate::new(settings.clone()))),
        _ => None,
    });
    registry.register("text-watermark", |settings| match settings {
        NodeSettings::TextWatermark(settings) => Some(boxed(TextWatermark::new(settings.clone()))),
        _ => None,
    });
    registry.register("set-copyright", |settings| match settings {
        NodeSettings::SetCopyright(settings) => Some(boxed(SetCopyright::new(settings.clone()))),
        _ => None,
    });
    registry.register("best-format", |settings| match settings {
        NodeSettings::BestFormat(settings) => Some(boxed(BestFormat::new(settings.clone()))),
        _ => None,
    });
    registry.register("responsive-set", |settings| match settings {
        NodeSettings::ResponsiveSet(settings) => Some(boxed(ResponsiveSet::new(settings.clone()))),
        _ => None,
    });
    registry.register("favicon", |settings| match settings {
        NodeSettings::Favicon(settings) => Some(boxed(Favicon::new(settings.clone()))),
        _ => None,
    });
    registry.register("placeholder", |settings| match settings {
        NodeSettings::Placeholder(settings) => Some(boxed(Placeholder::new(settings.clone()))),
        _ => None,
    });
    registry.register("contact-sheet", |settings| match settings {
        NodeSettings::ContactSheet(settings) => Some(boxed(ContactSheet::new(settings.clone()))),
        _ => None,
    });
    registry.register("images-to-pdf", |settings| match settings {
        NodeSettings::ImagesToPdf(settings) => Some(boxed(ImagesToPdf::new(settings.clone()))),
        _ => None,
    });
}
