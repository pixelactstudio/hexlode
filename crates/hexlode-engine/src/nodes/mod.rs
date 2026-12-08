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
}
