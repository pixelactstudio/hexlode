//! Inspect and Compare: nodes that report a record about each item and pass it on unchanged.
//!
//! Inspect reads the orientation tag as the native engine does everywhere, so a damaged or
//! out-of-range tag reads as 1 where the browser shows its raw value.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::error::NodeError;
use crate::exif;
use crate::image::image_of;
use crate::imaging::colour::{js_number, js_round};
use crate::item::ItemMeta;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

fn text(value: Option<String>) -> Value {
    value.map_or(Value::Null, Value::from)
}

fn yes_no(value: bool) -> Value {
    Value::from(if value { "Yes" } else { "No" })
}

fn size(value: Option<u64>) -> Value {
    value.map_or(Value::Null, Value::from)
}

fn dimension(value: Option<u32>) -> Value {
    value.map_or(Value::Null, Value::from)
}

/// The Inspect node: records format, dimensions, size and metadata.
pub struct Inspect;

impl Node for Inspect {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Inspect"));
        };
        let image = image_of(&item, "Inspect")?;
        let metadata = &image.metadata;
        let block = metadata.exif.as_deref();
        let tag = |tag: u16| block.and_then(|block| exif::summary_text(block, tag));
        let camera: Vec<String> = [tag(exif::MAKE_TAG), tag(exif::MODEL_TAG)]
            .into_iter()
            .flatten()
            .collect();
        let (width, height) = item.meta.display_size();
        let fields = BTreeMap::from([
            ("format".to_owned(), Value::from(item.meta.format.label())),
            ("width".to_owned(), Value::from(width)),
            ("height".to_owned(), Value::from(height)),
            ("size".to_owned(), size(item.meta.size)),
            (
                "camera".to_owned(),
                if camera.is_empty() {
                    Value::Null
                } else {
                    Value::from(camera.join(" "))
                },
            ),
            (
                "dateTaken".to_owned(),
                text(
                    block
                        .and_then(|block| exif::exif_ifd_summary_text(block, exif::DATE_TAKEN_TAG)),
                ),
            ),
            (
                "location".to_owned(),
                yes_no(block.is_some_and(exif::has_gps)),
            ),
            ("copyright".to_owned(), text(tag(exif::COPYRIGHT_TAG))),
            ("artist".to_owned(), text(tag(exif::ARTIST_TAG))),
            (
                "orientation".to_owned(),
                Value::from(exif::orientation(block)),
            ),
            ("colourProfile".to_owned(), yes_no(metadata.icc.is_some())),
            ("xmp".to_owned(), yes_no(metadata.xmp.is_some())),
        ]);
        context.record(item.meta.name.clone(), fields);
        Ok(vec![NodeResult::out(item)])
    }
}

/// The share of the source's size an item saved, in percent with one decimal, or `null` when
/// the item has no encoded size.
fn saved_percent(meta: &ItemMeta) -> Value {
    meta.size.map_or(Value::Null, |size| {
        let saved = 1.0 - size as f64 / meta.source.size as f64;
        js_number(js_round(saved * 1_000.0) / 10.0)
    })
}

/// The Compare node: records the item's format, size and dimensions beside its source's.
pub struct Compare;

impl Node for Compare {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Compare"));
        };
        image_of(&item, "Compare")?;
        let meta = &item.meta;
        let fields = BTreeMap::from([
            (
                "sourceFormat".to_owned(),
                Value::from(meta.source.format.label()),
            ),
            ("format".to_owned(), Value::from(meta.format.label())),
            ("sourceSize".to_owned(), Value::from(meta.source.size)),
            ("size".to_owned(), size(meta.size)),
            ("savedPercent".to_owned(), saved_percent(meta)),
            ("sourceWidth".to_owned(), dimension(meta.source.width)),
            ("sourceHeight".to_owned(), dimension(meta.source.height)),
            ("width".to_owned(), dimension(meta.width)),
            ("height".to_owned(), dimension(meta.height)),
        ]);
        context.record(meta.name.clone(), fields);
        Ok(vec![NodeResult::out(item)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::RunEvent;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    fn record(harness: &Harness) -> (String, BTreeMap<String, Value>) {
        let events = harness.events.lock().unwrap();
        events
            .iter()
            .find_map(|event| match event {
                RunEvent::NodeRecord { record, .. } => {
                    Some((record.name.clone(), record.fields.clone()))
                }
                _ => None,
            })
            .unwrap()
    }

    #[test]
    fn inspect_records_upright_size_and_metadata() {
        let harness = Harness::new();
        let item = pixel_item("trip/a.png", 48, 32, 6);
        let cell = item.image().unwrap().pixels.clone();
        let (_, same) = only_output(harness.run(&Inspect, item, None).unwrap());
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
        let (name, fields) = record(&harness);
        assert_eq!(name, "trip/a.png");
        assert_eq!(fields["format"], "PNG");
        assert_eq!(
            (fields["width"].clone(), fields["height"].clone()),
            (Value::from(32), Value::from(48))
        );
        assert_eq!(fields["size"], Value::Null);
        assert_eq!(fields["camera"], Value::Null);
        assert_eq!(fields["location"], "No");
        assert_eq!(fields["orientation"], 1);
        assert_eq!(fields["colourProfile"], "No");
    }

    #[test]
    fn compare_records_the_saving() {
        let harness = Harness::new();
        let mut item = pixel_item("a.webp", 48, 32, 1);
        item.meta.size = Some(3);
        item.meta.source.size = 8;
        harness.run(&Compare, item, None).unwrap();
        let (_, fields) = record(&harness);
        // 1 - 3 / 8 = 62.5%.
        assert_eq!(fields["savedPercent"].to_string(), "62.5");
        assert_eq!(fields["sourceSize"], 8);
        assert_eq!(fields["width"], 48);
        assert_eq!(fields["format"], "PNG");
    }

    #[test]
    fn compare_without_an_encoded_size_records_null() {
        let harness = Harness::new();
        harness
            .run(&Compare, pixel_item("a.png", 4, 2, 1), None)
            .unwrap();
        let (_, fields) = record(&harness);
        assert_eq!(fields["savedPercent"], Value::Null);
        assert_eq!(fields["size"], Value::Null);
    }
}
