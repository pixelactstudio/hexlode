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
    registry.register("compress-to-size", |settings| match settings {
        NodeSettings::CompressToSize(settings) => boxed(CompressToSize::new(settings.clone())),
        _ => None,
    });
    registry.register("optimize-png", |settings| match settings {
        NodeSettings::OptimizePng(settings) => boxed(OptimizePng::new(settings.clone())),
        _ => None,
    });
    registry.register("deduplicate", |settings| match settings {
        NodeSettings::Deduplicate(settings) => boxed(Deduplicate::new(settings.clone())),
        _ => None,
    });
    registry.register("text-watermark", |settings| match settings {
        NodeSettings::TextWatermark(settings) => boxed(TextWatermark::new(settings.clone())),
        _ => None,
    });
    registry.register("set-copyright", |settings| match settings {
        NodeSettings::SetCopyright(settings) => boxed(SetCopyright::new(settings.clone())),
        _ => None,
    });
    registry.register("best-format", |settings| match settings {
        NodeSettings::BestFormat(settings) => boxed(BestFormat::new(settings.clone())),
        _ => None,
    });
    registry.register("responsive-set", |settings| match settings {
        NodeSettings::ResponsiveSet(settings) => boxed(ResponsiveSet::new(settings.clone())),
        _ => None,
    });
    registry.register("favicon", |settings| match settings {
        NodeSettings::Favicon(settings) => boxed(Favicon::new(settings.clone())),
        _ => None,
    });
    registry.register("placeholder", |settings| match settings {
        NodeSettings::Placeholder(settings) => boxed(Placeholder::new(settings.clone())),
        _ => None,
    });
    registry.register("contact-sheet", |settings| match settings {
        NodeSettings::ContactSheet(settings) => boxed(ContactSheet::new(settings.clone())),
        _ => None,
    });
    registry.register("images-to-pdf", |settings| match settings {
        NodeSettings::ImagesToPdf(settings) => boxed(ImagesToPdf::new(settings.clone())),
        _ => None,
    });
}
