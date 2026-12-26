//! Best format: encodes the image in each candidate format and keeps the smallest file, or the
//! file as it arrived when that is smaller still.

use std::collections::BTreeMap;

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::BestFormatSettings;
use hexlode_format::catalogue::output::EncoderSettings;
use serde_json::Value;

use crate::captured::Captured;
use crate::error::{NodeError, codes};
use crate::image::{encode_image, image_of, pixels_of};
use crate::item::Item;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

const LABEL: &str = "Best format";

/// The Best format node.
pub struct BestFormat {
    settings: BestFormatSettings,
}

impl BestFormat {
    /// Best format with its settings.
    pub fn new(settings: BestFormatSettings) -> Self {
        Self { settings }
    }

    /// The candidate formats, each once, in the order listed (`uniqueFormats`).
    fn formats(&self) -> Vec<ItemFormat> {
        let mut formats: Vec<ItemFormat> = Vec::new();
        for format in self
            .settings
            .formats
            .iter()
            .filter_map(|format| ItemFormat::parse(format.as_str()))
        {
            if !formats.contains(&format) {
                formats.push(format);
            }
        }
        formats
    }
}

impl Node for BestFormat {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let image = image_of(&item, LABEL)?;
        let mut sizes: BTreeMap<String, Value> = BTreeMap::new();
        let original = image
            .encoded
            .as_ref()
            .filter(|_| self.settings.keep_original)
            .map(|bytes| bytes.len() as u64);
        if let Some(size) = original {
            sizes.insert("original".to_owned(), Value::from(size));
        }
        let mut best: Option<(Item, Captured)> = None;
        // A smaller file that lost its transparency is not a better one.
        let transparent = pixels_of(image, context)?.has_transparency();
        let fitting = self.formats();
        let mut formats = fitting.clone();
        formats.retain(|&format| !(transparent && format == ItemFormat::Jpeg));
        if formats.is_empty() {
            formats = fitting;
        }
        for format in formats {
            let settings = EncoderSettings::with_quality(format, self.settings.quality)
                .ok_or_else(|| {
                    NodeError::new(
                        codes::UNSUPPORTED_FORMAT,
                        format!("Hexlode cannot write {}.", format.label()),
                    )
                })?;
            let warnings = Captured::default();
            let encoded = warnings.run(context, |inner| {
                if transparent && format == ItemFormat::Jpeg {
                    inner.warn(
                        "transparency_filled",
                        "JPEG cannot keep transparency, so it was filled with white.",
                    );
                }
                encode_image(&item, image, &settings, inner)
            })?;
            let size = encoded.meta.size.unwrap_or(u64::MAX);
            sizes.insert(format.as_str().to_owned(), Value::from(size));
            let smaller = best
                .as_ref()
                .is_none_or(|(known, _)| size < known.meta.size.unwrap_or(u64::MAX));
            if smaller {
                best = Some((encoded, warnings));
            }
        }
        let keeps_original = original.is_some_and(|original| {
            best.as_ref()
                .is_none_or(|(known, _)| original <= known.meta.size.unwrap_or(0))
        });
        let chosen = match best {
            Some((encoded, warnings)) if !keeps_original => {
                warnings.report(context);
                encoded
            }
            _ => item.clone(),
        };
        sizes.insert("format".to_owned(), Value::from(chosen.meta.format.label()));
        context.record(item.meta.name.clone(), sizes);
        Ok(vec![NodeResult::out(chosen)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::RunEvent;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::{encoded_item, pixel_item};
    use hexlode_format::catalogue::output::CandidateFormat;

    fn node(formats: &[CandidateFormat], keep_original: bool) -> BestFormat {
        BestFormat::new(BestFormatSettings {
            formats: formats.to_vec(),
            quality: 75,
            keep_original,
        })
    }

    fn record(harness: &Harness) -> BTreeMap<String, Value> {
        harness
            .events
            .lock()
            .unwrap()
            .iter()
            .find_map(|event| match event {
                RunEvent::NodeRecord { record, .. } => Some(record.fields.clone()),
                _ => None,
            })
            .unwrap()
    }

    #[test]
    fn the_smallest_candidate_wins() {
        let harness = Harness::new();
        let formats = [
            CandidateFormat::Png,
            CandidateFormat::Jpeg,
            CandidateFormat::Png,
        ];
        let (_, item) = only_output(
            harness
                .run(&node(&formats, false), pixel_item("a.png", 64, 64, 1), None)
                .unwrap(),
        );
        let fields = record(&harness);
        let png = fields["png"].as_u64().unwrap();
        let jpeg = fields["jpeg"].as_u64().unwrap();
        let (format, size) = if png <= jpeg {
            (ItemFormat::Png, png)
        } else {
            (ItemFormat::Jpeg, jpeg)
        };
        assert_eq!(item.meta.format, format);
        assert_eq!(item.meta.size, Some(size));
        assert_eq!(fields["format"], Value::from(format.label()));
        assert_eq!(fields.len(), 3, "each format is tried once: {fields:?}");
    }

    #[test]
    fn an_original_no_larger_than_every_candidate_is_kept() {
        // A PNG this node made: encoding its pixels again gives a file of the same size.
        let (_, made) = only_output(
            Harness::new()
                .run(
                    &node(&[CandidateFormat::Png], false),
                    pixel_item("a.png", 64, 64, 1),
                    None,
                )
                .unwrap(),
        );
        let offered = encoded_item("a.png", made.image().unwrap().encoded.as_ref().unwrap());
        let before = offered.image().unwrap().encoded.clone().unwrap();
        let harness = Harness::new();
        let (_, kept) = only_output(
            harness
                .run(&node(&[CandidateFormat::Png], true), offered, None)
                .unwrap(),
        );
        assert!(std::sync::Arc::ptr_eq(
            kept.image().unwrap().encoded.as_ref().unwrap(),
            &before
        ));
        let fields = record(&harness);
        assert_eq!(fields["original"], fields["png"]);
        assert_eq!(fields["format"], Value::from("PNG"));
    }
}
