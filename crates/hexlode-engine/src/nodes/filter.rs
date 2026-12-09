//! Filter: routes items by rules. The first rule an item matches decides its port; items that
//! match no rule leave by `else`.

use hexlode_format::catalogue::input::{
    CompareOperator, DimensionField, FormatOperator, Shape, TransparencyOperator,
};
use hexlode_format::catalogue::{FilterCondition, FilterRule, FilterSettings};

use crate::error::NodeError;
use crate::image::{image_of, pixels_of};
use crate::item::ItemMeta;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The port of items that match no rule.
pub const ELSE_PORT: &str = hexlode_format::catalogue::input::ELSE_PORT;

/// The Filter node.
pub struct Filter {
    settings: FilterSettings,
}

impl Filter {
    /// Filter with its rules.
    pub fn new(settings: FilterSettings) -> Self {
        Self { settings }
    }
}

fn compare(operator: CompareOperator, value: f64, limit: f64) -> bool {
    match operator {
        CompareOperator::Less => value < limit,
        CompareOperator::More => value > limit,
    }
}

/// Whether the rule matches from the meta alone, or `None` when it needs more (`matchesFromMeta`).
fn matches_from_meta(rule: &FilterRule, meta: &ItemMeta) -> Option<bool> {
    let (width, height) = meta.display_size();
    Some(match &rule.condition {
        FilterCondition::Format { operator, formats } => {
            let listed = formats.contains(&meta.format);
            match operator {
                FormatOperator::Is => listed,
                FormatOperator::IsNot => !listed,
            }
        }
        FilterCondition::FileSize {
            operator,
            kilobytes,
        } => compare(*operator, meta.size? as f64 / 1024.0, *kilobytes),
        FilterCondition::Dimension {
            field,
            operator,
            pixels,
        } => {
            let value = match field {
                DimensionField::Width => width,
                DimensionField::Height => height,
                DimensionField::LongestEdge => width.max(height),
            };
            compare(*operator, f64::from(value), f64::from(*pixels))
        }
        FilterCondition::Orientation { orientation } => {
            let shape = match width.cmp(&height) {
                std::cmp::Ordering::Equal => Shape::Square,
                std::cmp::Ordering::Greater => Shape::Landscape,
                std::cmp::Ordering::Less => Shape::Portrait,
            };
            shape == *orientation
        }
        FilterCondition::Transparency { .. } => return None,
    })
}

impl Node for Filter {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Filter"));
        };
        for rule in &self.settings.rules {
            let matches = match (matches_from_meta(rule, &item.meta), &rule.condition) {
                (Some(matches), _) => matches,
                (None, FilterCondition::Transparency { operator }) => {
                    let transparent =
                        pixels_of(image_of(&item, "Filter")?, context)?.has_transparency();
                    match operator {
                        TransparencyOperator::Has => transparent,
                        TransparencyOperator::HasNot => !transparent,
                    }
                }
                (None, _) => false,
            };
            if matches {
                return Ok(vec![NodeResult::Output {
                    port: rule.id.clone(),
                    item,
                }]);
            }
        }
        Ok(vec![NodeResult::Output {
            port: ELSE_PORT.to_owned(),
            item,
        }])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::{alpha_item, pixel_item};
    use hexlode_format::ItemFormat;
    use serde_json::json;

    fn filter(rules: serde_json::Value) -> Filter {
        let mut value = json!({});
        value["rules"] = rules;
        match hexlode_format::NodeSettings::parse("filter", &value).unwrap() {
            hexlode_format::NodeSettings::Filter(settings) => Filter::new(settings),
            _ => unreachable!(),
        }
    }

    fn port(node: &Filter, item: crate::item::Item) -> String {
        only_output(Harness::new().run(node, item, None).unwrap()).0
    }

    #[test]
    fn the_first_matching_rule_wins() {
        let node = filter(json!([
            { "id": "wide", "field": "width", "operator": "more", "pixels": 40 },
            { "id": "png", "field": "format", "formats": ["png"] },
        ]));
        assert_eq!(port(&node, pixel_item("a.png", 48, 32, 1)), "wide");
        assert_eq!(port(&node, pixel_item("a.png", 30, 32, 1)), "png");
        let mut jpeg = pixel_item("a.jpg", 30, 32, 1);
        jpeg.meta.format = ItemFormat::Jpeg;
        assert_eq!(port(&node, jpeg), "else");
    }

    #[test]
    fn dimensions_and_shapes_use_the_displayed_size() {
        let node = filter(
            json!([{ "id": "portrait", "field": "orientation", "orientation": "portrait" }]),
        );
        assert_eq!(port(&node, pixel_item("a.png", 48, 32, 6)), "portrait");
        assert_eq!(port(&node, pixel_item("a.png", 48, 32, 1)), "else");
        let square =
            filter(json!([{ "id": "square", "field": "orientation", "orientation": "square" }]));
        assert_eq!(port(&square, pixel_item("a.png", 8, 8, 1)), "square");
    }

    #[test]
    fn file_sizes_need_an_encoded_size() {
        let node = filter(
            json!([{ "id": "small", "field": "fileSize", "operator": "less", "kilobytes": 1 }]),
        );
        let mut item = pixel_item("a.png", 4, 4, 1);
        assert_eq!(port(&node, item.clone()), "else");
        item.meta.size = Some(1000);
        assert_eq!(port(&node, item.clone()), "small");
        item.meta.size = Some(1024);
        assert_eq!(port(&node, item), "else");
    }

    #[test]
    fn transparency_reads_the_pixels() {
        let node = filter(json!([{ "id": "clear", "field": "transparency", "operator": "has" }]));
        assert_eq!(port(&node, alpha_item()), "clear");
        assert_eq!(port(&node, pixel_item("a.png", 4, 4, 1)), "else");
    }
}
