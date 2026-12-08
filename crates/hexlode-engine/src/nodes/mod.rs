//! The nodes the native engine implements. Each module mirrors its definition in
//! `packages/core/src/nodes/definitions/`.
//!
//! To add a node: write a module with a type that implements [`Node`](crate::node::Node), match
//! its [`NodeSettings`] variant in a factory, register the factory below, add the node to
//! `packages/conformance/support.json` as native, and add a conformance case that uses it.

mod convert;
mod crop;
mod files;
mod filter;
mod output;
mod rename;
mod resize;
mod rotate;
mod strip_metadata;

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

pub use convert::Convert;
pub use crop::{Crop, plan_crop};
pub use files::Files;
pub use filter::{ELSE_PORT, Filter};
pub use output::Output;
pub use rename::{Rename, render_name};
pub use resize::{CropArea, Resize, ResizePlan, plan_resize, plan_stored_resize};
pub use rotate::Rotate;
pub use strip_metadata::StripMetadata;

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

fn boxed(node: impl Node + 'static) -> Option<Box<dyn Node>> {
    Some(Box::new(node))
}

/// Registers every built-in node.
pub(crate) fn register(registry: &mut Registry) {
    registry.register("files", |settings| match settings {
        NodeSettings::Files(_) => boxed(Files),
        _ => None,
    });
    registry.register("filter", |settings| match settings {
        NodeSettings::Filter(settings) => boxed(Filter::new(settings.clone())),
        _ => None,
    });
    registry.register("resize", |settings| match settings {
        NodeSettings::Resize(settings) => boxed(Resize::new(settings.clone())),
        _ => None,
    });
    registry.register("crop", |settings| match settings {
        NodeSettings::Crop(settings) => boxed(Crop::new(settings.clone())),
        _ => None,
    });
    registry.register("rotate", |settings| match settings {
        NodeSettings::Rotate(settings) => boxed(Rotate::new(settings.clone())),
        _ => None,
    });
    registry.register("strip-metadata", |settings| match settings {
        NodeSettings::StripMetadata(settings) => boxed(StripMetadata::new(settings.clone())),
        _ => None,
    });
    registry.register("convert", |settings| match settings {
        NodeSettings::Convert(settings) => boxed(Convert::new(settings.clone())),
        _ => None,
    });
    registry.register("rename", |settings| match settings {
        NodeSettings::Rename(settings) => boxed(Rename::new(settings.clone())),
        _ => None,
    });
    registry.register("output", |settings| match settings {
        NodeSettings::Output(_) => boxed(Output),
        _ => None,
    });
    register_pixel_nodes(registry);
}

/// Registers the nodes that report on items or change their pixels in place: Inspect, Compare,
/// Auto-trim, Pad / Extend, Pixel-art upscale, Split / Tile, Adjust, Filters, Sharpen / Blur,
/// Background, Image watermark, Border / Rounded corners and Palette.
fn register_pixel_nodes(registry: &mut Registry) {
    registry.register("inspect", |settings| match settings {
        NodeSettings::Inspect(_) => boxed(Inspect),
        _ => None,
    });
    registry.register("compare", |settings| match settings {
        NodeSettings::Compare(_) => boxed(Compare),
        _ => None,
    });
    registry.register("auto-trim", |settings| match settings {
        NodeSettings::AutoTrim(settings) => boxed(AutoTrim::new(settings.clone())),
        _ => None,
    });
    registry.register("pad", |settings| match settings {
        NodeSettings::Pad(settings) => boxed(Pad::new(settings.clone())),
        _ => None,
    });
    registry.register("pixel-art", |settings| match settings {
        NodeSettings::PixelArt(settings) => boxed(PixelArt::new(settings.clone())),
        _ => None,
    });
    registry.register("split", |settings| match settings {
        NodeSettings::Split(settings) => boxed(Split::new(settings.clone())),
        _ => None,
    });
    registry.register("adjust", |settings| match settings {
        NodeSettings::Adjust(settings) => boxed(Adjust::new(settings.clone())),
        _ => None,
    });
    registry.register("filters", |settings| match settings {
        NodeSettings::Filters(settings) => boxed(Filters::new(settings.clone())),
        _ => None,
    });
    registry.register("sharpen-blur", |settings| match settings {
        NodeSettings::SharpenBlur(settings) => boxed(SharpenBlur::new(settings.clone())),
        _ => None,
    });
    registry.register("background", |settings| match settings {
        NodeSettings::Background(settings) => boxed(Background::new(settings.clone())),
        _ => None,
    });
    registry.register("image-watermark", |settings| match settings {
        NodeSettings::ImageWatermark(settings) => boxed(ImageWatermark::new(settings.clone())),
        _ => None,
    });
    registry.register("border", |settings| match settings {
        NodeSettings::Border(settings) => boxed(Border::new(settings.clone())),
        _ => None,
    });
    registry.register("palette", |settings| match settings {
        NodeSettings::Palette(settings) => boxed(Palette::new(settings.clone())),
        _ => None,
    });
}
