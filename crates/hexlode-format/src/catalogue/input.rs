//! Input and routing nodes: Files, Filter, Inspect and Deduplicate.

use serde::ser::{Serialize, SerializeMap, Serializer};
use serde_json::Value;

use super::choice::choice;
use super::{OUTPUT_PORT_ID, Port};
use crate::fields::{Fields, SettingsError, string_value, whole_value};
use crate::items::{ItemFormat, ItemTypeSet};

/// Settings of a node that has none (Files, Inspect, Compare).
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct NoSettings {}

/// The most rules a Filter node may have.
pub const MAX_FILTER_RULES: usize = 12;
/// The longest rule id, which is also the rule's port id.
pub const MAX_RULE_ID_LENGTH: usize = 40;
/// The port items leave by when they match no rule.
pub const ELSE_PORT: &str = "else";

choice! {
    /// Whether a format rule lists the formats that match or the ones that do not.
    FormatOperator { Is = "is", IsNot = "isNot" }
}

choice! {
    /// Whether a value must be below or above the rule's limit.
    CompareOperator { Less = "less", More = "more" }
}

choice! {
    /// Which side a dimension rule measures.
    DimensionField { Width = "width", Height = "height", LongestEdge = "longestEdge" }
}

choice! {
    /// The shape an orientation rule matches.
    Shape { Landscape = "landscape", Portrait = "portrait", Square = "square" }
}

choice! {
    /// Whether a transparency rule matches images with or without transparent pixels.
    TransparencyOperator { Has = "has", HasNot = "hasNot" }
}

/// What a Filter rule tests.
#[derive(Debug, Clone, PartialEq)]
pub enum FilterCondition {
    /// The image format is (or is not) one of the listed formats.
    Format {
        /// Is or is not.
        operator: FormatOperator,
        /// Image formats, at least one.
        formats: Vec<ItemFormat>,
    },
    /// The encoded size is below or above a number of kilobytes (1024 bytes).
    FileSize {
        /// Less or more.
        operator: CompareOperator,
        /// The limit in kilobytes.
        kilobytes: f64,
    },
    /// The upright width, height or longest edge is below or above a number of pixels.
    Dimension {
        /// The side measured.
        field: DimensionField,
        /// Less or more.
        operator: CompareOperator,
        /// The limit in pixels.
        pixels: u32,
    },
    /// The upright image is landscape, portrait or square.
    Orientation {
        /// The shape matched.
        orientation: Shape,
    },
    /// The image has (or has no) pixels that are not fully opaque.
    Transparency {
        /// Has or has not.
        operator: TransparencyOperator,
    },
}

/// One rule of a Filter node. Its id is also the id of its output port.
#[derive(Debug, Clone, PartialEq)]
pub struct FilterRule {
    /// The rule's id and port id.
    pub id: String,
    /// What the rule tests.
    pub condition: FilterCondition,
}

impl FilterRule {
    /// The port label, as `describeRule` writes it.
    pub fn describe(&self) -> String {
        let sign = |operator: CompareOperator| match operator {
            CompareOperator::Less => "<",
            CompareOperator::More => ">",
        };
        match &self.condition {
            FilterCondition::Format { operator, formats } => {
                let names: Vec<&str> = formats.iter().copied().map(ItemFormat::label).collect();
                let names = names.join(", ");
                match operator {
                    FormatOperator::Is => names,
                    FormatOperator::IsNot => format!("Not {names}"),
                }
            }
            FilterCondition::FileSize {
                operator,
                kilobytes,
            } => format!("File size {} {kilobytes} KB", sign(*operator)),
            FilterCondition::Dimension {
                field,
                operator,
                pixels,
            } => {
                let label = match field {
                    DimensionField::Width => "Width",
                    DimensionField::Height => "Height",
                    DimensionField::LongestEdge => "Longest edge",
                };
                format!("{label} {} {pixels} px", sign(*operator))
            }
            FilterCondition::Orientation { orientation } => match orientation {
                Shape::Landscape => "Landscape".to_owned(),
                Shape::Portrait => "Portrait".to_owned(),
                Shape::Square => "Square".to_owned(),
            },
            FilterCondition::Transparency { operator } => match operator {
                TransparencyOperator::Has => "Has transparency".to_owned(),
                TransparencyOperator::HasNot => "No transparency".to_owned(),
            },
        }
    }

    /// Item types the rule matches whatever the pixels are. Only format rules match by type.
    fn always_matched(&self, available: ItemTypeSet) -> ItemTypeSet {
        let FilterCondition::Format { operator, formats } = &self.condition else {
            return ItemTypeSet::EMPTY;
        };
        let listed = ItemTypeSet::of(formats);
        match operator {
            FormatOperator::Is => available.intersect(listed),
            FormatOperator::IsNot => available.without(listed),
        }
    }

    fn parse(value: &Value) -> Result<Self, SettingsError> {
        let fields = Fields::new(value)?;
        let Value::Object(_) = value else {
            return Err(SettingsError::new("rule", "must be an object"));
        };
        let id = string_value(
            "id",
            fields.raw("id").unwrap_or(&Value::Null),
            1,
            MAX_RULE_ID_LENGTH,
        )?;
        let field = match fields.raw("field") {
            Some(Value::String(field)) => field.as_str(),
            _ => return Err(SettingsError::new("field", "must name what the rule tests")),
        };
        let condition = match field {
            "format" => {
                let operator =
                    fields.choice("operator", FormatOperator::Is, FormatOperator::parse)?;
                let formats = match fields.list("formats")? {
                    None => vec![ItemFormat::Png],
                    Some(values) => parse_image_formats(values)?,
                };
                FilterCondition::Format { operator, formats }
            }
            "fileSize" => FilterCondition::FileSize {
                operator: fields.choice(
                    "operator",
                    CompareOperator::More,
                    CompareOperator::parse,
                )?,
                kilobytes: fields.number("kilobytes", 500.0, 0.0, f64::MAX)?,
            },
            "orientation" => {
                if fields
                    .raw("operator")
                    .is_some_and(|operator| operator.as_str() != Some("is"))
                {
                    return Err(SettingsError::new("operator", "must be `is`"));
                }
                FilterCondition::Orientation {
                    orientation: fields.choice("orientation", Shape::Landscape, Shape::parse)?,
                }
            }
            "transparency" => FilterCondition::Transparency {
                operator: fields.choice(
                    "operator",
                    TransparencyOperator::Has,
                    TransparencyOperator::parse,
                )?,
            },
            other => match DimensionField::parse(other) {
                Some(dimension) => FilterCondition::Dimension {
                    field: dimension,
                    operator: fields.choice(
                        "operator",
                        CompareOperator::More,
                        CompareOperator::parse,
                    )?,
                    pixels: fields.integer("pixels", 2000, 0, u32::MAX)?,
                },
                None => return Err(SettingsError::new("field", format!("cannot be `{other}`"))),
            },
        };
        Ok(Self { id, condition })
    }
}

fn parse_image_formats(values: &[Value]) -> Result<Vec<ItemFormat>, SettingsError> {
    if values.is_empty() {
        return Err(SettingsError::new(
            "formats",
            "must list at least one format",
        ));
    }
    values
        .iter()
        .enumerate()
        .map(|(index, value)| {
            value
                .as_str()
                .and_then(ItemFormat::parse)
                .filter(|format| format.is_image())
                .ok_or_else(|| {
                    SettingsError::new(format!("formats.{index}"), "must be an image format")
                })
        })
        .collect()
}

impl Serialize for FilterRule {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(None)?;
        map.serialize_entry("id", &self.id)?;
        match &self.condition {
            FilterCondition::Format { operator, formats } => {
                map.serialize_entry("field", "format")?;
                map.serialize_entry("operator", operator)?;
                map.serialize_entry("formats", formats)?;
            }
            FilterCondition::FileSize {
                operator,
                kilobytes,
            } => {
                map.serialize_entry("field", "fileSize")?;
                map.serialize_entry("operator", operator)?;
                map.serialize_entry("kilobytes", kilobytes)?;
            }
            FilterCondition::Dimension {
                field,
                operator,
                pixels,
            } => {
                map.serialize_entry("field", field)?;
                map.serialize_entry("operator", operator)?;
                map.serialize_entry("pixels", pixels)?;
            }
            FilterCondition::Orientation { orientation } => {
                map.serialize_entry("field", "orientation")?;
                map.serialize_entry("operator", "is")?;
                map.serialize_entry("orientation", orientation)?;
            }
            FilterCondition::Transparency { operator } => {
                map.serialize_entry("field", "transparency")?;
                map.serialize_entry("operator", operator)?;
            }
        }
        map.end()
    }
}

/// Filter: routes items by the first rule they match.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct FilterSettings {
    /// The rules, tried in order.
    pub rules: Vec<FilterRule>,
}

impl Default for FilterSettings {
    fn default() -> Self {
        Self {
            rules: vec![FilterRule {
                id: "rule-1".to_owned(),
                condition: FilterCondition::Format {
                    operator: FormatOperator::Is,
                    formats: vec![ItemFormat::Png],
                },
            }],
        }
    }
}

impl FilterSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let Some(values) = fields.list("rules")? else {
            return Ok(Self::default());
        };
        if values.len() > MAX_FILTER_RULES {
            return Err(SettingsError::new(
                "rules",
                format!("can hold at most {MAX_FILTER_RULES} rules"),
            ));
        }
        let rules = values
            .iter()
            .enumerate()
            .map(|(index, value)| {
                FilterRule::parse(value).map_err(|error| error.within(&format!("rules.{index}")))
            })
            .collect::<Result<_, _>>()?;
        Ok(Self { rules })
    }

    /// One port per rule, then the port for everything else.
    pub fn ports(&self) -> Vec<Port> {
        self.rules
            .iter()
            .map(|rule| Port::new(&rule.id, &rule.describe()))
            .chain(std::iter::once(Port::new(ELSE_PORT, "Everything else")))
            .collect()
    }

    /// What can leave a port, given what enters the node.
    pub fn produces(&self, input: ItemTypeSet, port: &str) -> ItemTypeSet {
        let mut available = input;
        for rule in &self.rules {
            let always = rule.always_matched(available);
            if rule.id == port {
                return match rule.condition {
                    FilterCondition::Format { .. } => always,
                    _ => available,
                };
            }
            available = available.without(always);
        }
        available
    }
}

choice! {
    /// How Deduplicate compares images.
    DeduplicateMode { Exact = "exact", Near = "near" }
}

choice! {
    /// Which image of a group of duplicates stays.
    DeduplicateKeep { First = "first", Largest = "largest" }
}

/// The port duplicates leave by.
pub const DUPLICATES_PORT: &str = "duplicates";

/// Deduplicate: drops exact duplicates, or near duplicates by fingerprint.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct DeduplicateSettings {
    /// Exact compares every pixel; near compares fingerprints.
    pub mode: DeduplicateMode,
    /// Near duplicates: the share of fingerprint bits that may differ, in percent.
    pub difference: f64,
    /// Which image of a group stays.
    pub keep: DeduplicateKeep,
}

impl Default for DeduplicateSettings {
    fn default() -> Self {
        Self {
            mode: DeduplicateMode::Near,
            difference: 8.0,
            keep: DeduplicateKeep::First,
        }
    }
}

impl DeduplicateSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            mode: fields.choice("mode", defaults.mode, DeduplicateMode::parse)?,
            difference: fields.number("difference", defaults.difference, 0.0, 30.0)?,
            keep: fields.choice("keep", defaults.keep, DeduplicateKeep::parse)?,
        })
    }

    /// Unique items leave by `out`, duplicates by `duplicates`.
    pub fn ports() -> Vec<Port> {
        vec![
            Port::new(OUTPUT_PORT_ID, "Unique"),
            Port::new(DUPLICATES_PORT, "Duplicates"),
        ]
    }
}

/// A whole number setting read from a raw list entry, for lists of numbers.
pub(crate) fn whole_entries(
    key: &str,
    values: &[Value],
    min: u32,
    max: u32,
) -> Result<Vec<u32>, SettingsError> {
    values
        .iter()
        .enumerate()
        .map(|(index, value)| whole_value(&format!("{key}.{index}"), value, min, max))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn filter(value: &Value) -> Result<FilterSettings, SettingsError> {
        FilterSettings::parse(Fields::new(value).unwrap())
    }

    #[test]
    fn filter_defaults_to_one_png_rule() {
        let settings = filter(&json!({})).unwrap();
        assert_eq!(settings, FilterSettings::default());
        let ports = settings.ports();
        assert_eq!(ports[0].id, "rule-1");
        assert_eq!(ports[0].label, "PNG");
        assert_eq!(ports[1].id, "else");
        assert_eq!(ports[1].label, "Everything else");
    }

    #[test]
    fn filter_rules_parse_with_their_own_defaults() {
        let settings = filter(&json!({ "rules": [
            { "id": "big", "field": "fileSize" },
            { "id": "wide", "field": "longestEdge", "operator": "less", "pixels": 800 },
            { "id": "tall", "field": "orientation", "orientation": "portrait" },
            { "id": "clear", "field": "transparency", "operator": "hasNot" },
            { "id": "not-jpeg", "field": "format", "operator": "isNot", "formats": ["jpeg", "heic"] },
        ] }))
        .unwrap();
        let labels: Vec<String> = settings
            .ports()
            .into_iter()
            .map(|port| port.label)
            .collect();
        assert_eq!(
            labels,
            [
                "File size > 500 KB",
                "Longest edge < 800 px",
                "Portrait",
                "No transparency",
                "Not JPEG, HEIC",
                "Everything else",
            ]
        );
    }

    #[test]
    fn filter_refuses_bad_rules() {
        assert!(filter(&json!({ "rules": [{ "id": "", "field": "format" }] })).is_err());
        assert!(filter(&json!({ "rules": [{ "id": "a", "field": "colour" }] })).is_err());
        assert!(
            filter(&json!({ "rules": [{ "id": "a", "field": "format", "formats": [] }] })).is_err()
        );
        assert!(
            filter(&json!({ "rules": [{ "id": "a", "field": "format", "formats": ["pdf"] }] }))
                .is_err()
        );
        let error = filter(&json!({ "rules": [{ "id": "a", "field": "width", "pixels": 1.5 }] }))
            .unwrap_err();
        assert_eq!(error.field, "rules.0.pixels");
        let many: Vec<Value> = (0..13)
            .map(|index| json!({ "id": format!("r{index}"), "field": "format" }))
            .collect();
        assert!(filter(&json!({ "rules": many })).is_err());
    }

    #[test]
    fn filter_ports_narrow_by_format_rules() {
        let settings = filter(&json!({ "rules": [
            { "id": "png", "field": "format", "formats": ["png"] },
            { "id": "big", "field": "fileSize" },
        ] }))
        .unwrap();
        let input = ItemTypeSet::ALL_IMAGES;
        assert_eq!(
            settings.produces(input, "png"),
            ItemTypeSet::single(ItemFormat::Png)
        );
        let rest = input.without(ItemTypeSet::single(ItemFormat::Png));
        assert_eq!(settings.produces(input, "big"), rest);
        assert_eq!(settings.produces(input, "else"), rest);
    }

    #[test]
    fn filter_rules_serialise_as_the_browser_writes_them() {
        let settings = FilterSettings::default();
        assert_eq!(
            serde_json::to_value(&settings).unwrap(),
            json!({ "rules": [{ "id": "rule-1", "field": "format", "operator": "is", "formats": ["png"] }] })
        );
    }

    #[test]
    fn whole_entries_check_each_number() {
        assert_eq!(
            whole_entries("widths", &[json!(16), json!(20.0)], 16, 100).unwrap(),
            [16, 20]
        );
        let error = whole_entries("widths", &[json!(16), json!(8)], 16, 100).unwrap_err();
        assert_eq!(error.field, "widths.1");
    }
}
