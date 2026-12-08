//! The manifest a module describes itself with, and its settings: the subset of JSON Schema that
//! `@hexlode/format` defines in `custom-node-manifest.ts`, checked by the same rules. One flat
//! object of `number`, `integer`, `string` and `boolean` settings with `properties`, `required`,
//! `enum`, `minimum`, `maximum` and `default`, plus `title` and `description`. Anything else is
//! refused, so no engine meets a keyword it would ignore.
//!
//! Lengths count UTF-16 code units, as JavaScript does.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};

use crate::error::HostError;

/// The longest name.
const MAX_NAME_LENGTH: usize = 60;
/// The longest version.
const MAX_VERSION_LENGTH: usize = 32;
/// The longest description, of the node, the settings or one setting.
const MAX_DESCRIPTION_LENGTH: usize = 500;
/// The most settings a node may have.
const MAX_SETTINGS: usize = 32;
/// The most values an enumerated setting may list.
const MAX_ENUM_VALUES: usize = 32;
/// The longest title.
const MAX_LABEL_LENGTH: usize = 80;
/// The longest text a string setting may hold.
const MAX_TEXT_LENGTH: usize = 1000;
/// The longest setting key.
const MAX_SETTING_KEY_LENGTH: usize = 80;
/// Whole numbers up to this size are exact in a JavaScript number, and are written as integers.
const MAX_EXACT_INTEGER: f64 = 9_007_199_254_740_992.0;

/// What a custom node says about itself through `hexlode_manifest`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    /// The node's name: up to 60 characters, not blank.
    pub name: String,
    /// `MAJOR.MINOR.PATCH` with an optional `-prerelease`, up to 32 characters.
    pub version: String,
    /// What the node does, up to 500 characters. Required, and may be empty.
    pub description: String,
    /// The node's settings.
    pub settings: SettingsSchema,
}

/// The settings of a custom node: one flat object, `{ "type": "object", "properties": … }`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SettingsSchema {
    /// Always `"object"`.
    #[serde(rename = "type")]
    pub kind: ObjectType,
    /// A title for people, 1 to 80 characters.
    #[serde(default, deserialize_with = "present")]
    pub title: Option<String>,
    /// A description for people, up to 500 characters.
    #[serde(default, deserialize_with = "present")]
    pub description: Option<String>,
    /// Up to 32 settings by key. A key is a letter, then letters, digits or underscores.
    pub properties: BTreeMap<String, Setting>,
    /// The keys that have no default and must be given.
    #[serde(default, deserialize_with = "present")]
    pub required: Option<Vec<String>>,
}

/// The only type a settings schema may have.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub enum ObjectType {
    /// `"object"`.
    #[serde(rename = "object")]
    Object,
}

/// One setting, by its `type`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Setting {
    /// Any finite number.
    Number(NumberSetting),
    /// A whole number.
    Integer(NumberSetting),
    /// Text up to 1000 characters.
    String(StringSetting),
    /// `true` or `false`.
    Boolean(BooleanSetting),
}

/// A `number` or `integer` setting.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NumberSetting {
    /// A title for people.
    #[serde(default, deserialize_with = "present")]
    pub title: Option<String>,
    /// A description for people.
    #[serde(default, deserialize_with = "present")]
    pub description: Option<String>,
    /// The smallest value allowed.
    #[serde(default, deserialize_with = "present")]
    pub minimum: Option<f64>,
    /// The largest value allowed.
    #[serde(default, deserialize_with = "present")]
    pub maximum: Option<f64>,
    /// The only values allowed, 1 to 32 of them.
    #[serde(default, rename = "enum", deserialize_with = "present")]
    pub values: Option<Vec<f64>>,
    /// The value when none is given.
    #[serde(default, deserialize_with = "present")]
    pub default: Option<f64>,
}

/// A `string` setting.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StringSetting {
    /// A title for people.
    #[serde(default, deserialize_with = "present")]
    pub title: Option<String>,
    /// A description for people.
    #[serde(default, deserialize_with = "present")]
    pub description: Option<String>,
    /// The only values allowed, 1 to 32 of them.
    #[serde(default, rename = "enum", deserialize_with = "present")]
    pub values: Option<Vec<String>>,
    /// The value when none is given.
    #[serde(default, deserialize_with = "present")]
    pub default: Option<String>,
}

/// A `boolean` setting.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BooleanSetting {
    /// A title for people.
    #[serde(default, deserialize_with = "present")]
    pub title: Option<String>,
    /// A description for people.
    #[serde(default, deserialize_with = "present")]
    pub description: Option<String>,
    /// The value when none is given.
    #[serde(default, deserialize_with = "present")]
    pub default: Option<bool>,
}

/// An optional field that, when present, must hold a value: `null` is refused, as zod's
/// `.optional()` refuses it.
fn present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(deserializer).map(Some)
}

impl Manifest {
    /// Reads and checks the manifest bytes a module returned.
    pub(crate) fn parse(bytes: &[u8], max_bytes: usize) -> Result<Self, HostError> {
        let bad = |reason| HostError::BadManifest { reason };
        if bytes.is_empty() || bytes.len() > max_bytes {
            return Err(bad("it must be between 1 byte and the size limit"));
        }
        let manifest: Self = serde_json::from_slice(bytes)
            .map_err(|_| bad("it is not UTF-8 JSON in the shape the ABI defines"))?;
        manifest.check().map_err(bad)?;
        Ok(manifest)
    }

    fn check(&self) -> Result<(), &'static str> {
        if utf16_len(&self.name) > MAX_NAME_LENGTH || self.name.trim().is_empty() {
            return Err("the name must be up to 60 characters and not blank");
        }
        if !version_is_valid(&self.version) {
            return Err("the version must be MAJOR.MINOR.PATCH with an optional -prerelease");
        }
        if utf16_len(&self.description) > MAX_DESCRIPTION_LENGTH {
            return Err("the description must be up to 500 characters");
        }
        self.settings.check()
    }
}

impl SettingsSchema {
    fn check(&self) -> Result<(), &'static str> {
        check_annotations(self.title.as_deref(), self.description.as_deref())?;
        if self.properties.len() > MAX_SETTINGS {
            return Err("a node has at most 32 settings");
        }
        for (key, setting) in &self.properties {
            if !key_is_valid(key) {
                return Err("a setting key must be a letter, then letters, digits or underscores");
            }
            setting.check()?;
        }
        if let Some(required) = &self.required {
            if required.len() > MAX_SETTINGS {
                return Err("a node has at most 32 required settings");
            }
            let mut seen = BTreeSet::new();
            for key in required {
                if !key_is_valid(key) || !self.properties.contains_key(key) {
                    return Err("a required setting must be described");
                }
                if !seen.insert(key) {
                    return Err("each setting is required once");
                }
            }
        }
        Ok(())
    }

    fn is_required(&self, key: &str) -> bool {
        self.required
            .as_ref()
            .is_some_and(|required| required.iter().any(|candidate| candidate == key))
    }

    /// Checks settings against the schema and fills in defaults, as
    /// `validateCustomNodeSettings` does: `null` counts as no settings, keys the schema does not
    /// describe are refused, a missing setting takes its default or must not be required, and
    /// every given value must fit its setting. Whole numbers are written without a fraction, as
    /// JavaScript writes them.
    pub fn validate(&self, settings: &Value) -> Result<Value, HostError> {
        let bad = |reason| HostError::BadSettings { reason };
        let empty = Map::new();
        let given = match settings {
            Value::Null => &empty,
            Value::Object(given) => given,
            _ => return Err(bad("the settings must be an object")),
        };
        if given.keys().any(|key| !self.properties.contains_key(key)) {
            return Err(bad("a setting is not described by the manifest"));
        }
        let mut data = Map::new();
        for (key, setting) in &self.properties {
            match given.get(key) {
                Some(value) => {
                    setting.check_value(value).map_err(bad)?;
                    data.insert(key.clone(), normalise(value));
                }
                None => match setting.default_value() {
                    Some(default) => {
                        data.insert(key.clone(), default);
                    }
                    None if self.is_required(key) => {
                        return Err(bad("a required setting is missing"));
                    }
                    None => {}
                },
            }
        }
        Ok(Value::Object(data))
    }

    /// The settings with nothing chosen: every default the schema gives.
    pub fn defaults(&self) -> Value {
        let data = self
            .properties
            .iter()
            .filter_map(|(key, setting)| Some((key.clone(), setting.default_value()?)))
            .collect();
        Value::Object(data)
    }
}

impl Setting {
    fn check(&self) -> Result<(), &'static str> {
        match self {
            Self::Number(number) | Self::Integer(number) => {
                check_annotations(number.title.as_deref(), number.description.as_deref())?;
                let range_is_empty = number
                    .minimum
                    .zip(number.maximum)
                    .is_some_and(|(minimum, maximum)| minimum > maximum);
                if range_is_empty {
                    return Err("a setting's minimum is above its maximum");
                }
                if let Some(values) = &number.values {
                    if values.is_empty() || values.len() > MAX_ENUM_VALUES {
                        return Err("an enum lists 1 to 32 values");
                    }
                    for &value in values {
                        self.check_number(value, false)?;
                    }
                }
                if let Some(default) = number.default {
                    self.check_number(default, true)?;
                }
            }
            Self::String(text) => {
                check_annotations(text.title.as_deref(), text.description.as_deref())?;
                if let Some(values) = &text.values {
                    if values.is_empty() || values.len() > MAX_ENUM_VALUES {
                        return Err("an enum lists 1 to 32 values");
                    }
                    if values
                        .iter()
                        .any(|value| utf16_len(value) > MAX_TEXT_LENGTH)
                    {
                        return Err("a setting's text must be at most 1000 characters");
                    }
                }
                if let Some(default) = &text.default {
                    self.check_value(&Value::String(default.clone()))?;
                }
            }
            Self::Boolean(boolean) => {
                check_annotations(boolean.title.as_deref(), boolean.description.as_deref())?;
            }
        }
        Ok(())
    }

    /// Why a value does not fit this setting, or nothing when it fits.
    fn check_value(&self, value: &Value) -> Result<(), &'static str> {
        match self {
            Self::Boolean(_) => {
                if value.is_boolean() {
                    Ok(())
                } else {
                    Err("a setting must be true or false")
                }
            }
            Self::String(text) => {
                let Some(given) = value.as_str() else {
                    return Err("a setting must be text");
                };
                if utf16_len(given) > MAX_TEXT_LENGTH {
                    return Err("a setting's text must be at most 1000 characters");
                }
                let listed = text
                    .values
                    .as_ref()
                    .is_none_or(|values| values.iter().any(|candidate| candidate == given));
                if !listed {
                    return Err("a setting must be one of the listed values");
                }
                Ok(())
            }
            Self::Number(_) | Self::Integer(_) => {
                let Some(given) = value.as_f64() else {
                    return Err("a setting must be a number");
                };
                self.check_number(given, true)
            }
        }
    }

    /// Checks a number against the type, the range and, when `use_enum` is set, the enum.
    #[allow(
        clippy::float_cmp,
        reason = "a value is in an enum only when it equals one of its numbers exactly, as in JavaScript"
    )]
    fn check_number(&self, value: f64, use_enum: bool) -> Result<(), &'static str> {
        let (Self::Number(number) | Self::Integer(number)) = self else {
            return Err("a setting must be a number");
        };
        if !value.is_finite() {
            return Err("a setting must be a number");
        }
        if matches!(self, Self::Integer(_)) && value.fract() != 0.0 {
            return Err("a setting must be a whole number");
        }
        if number.minimum.is_some_and(|minimum| value < minimum) {
            return Err("a setting is below its minimum");
        }
        if number.maximum.is_some_and(|maximum| value > maximum) {
            return Err("a setting is above its maximum");
        }
        let listed = !use_enum
            || number
                .values
                .as_ref()
                .is_none_or(|values| values.iter().any(|&candidate| candidate == value));
        if !listed {
            return Err("a setting must be one of the listed values");
        }
        Ok(())
    }

    fn default_value(&self) -> Option<Value> {
        match self {
            Self::Number(number) | Self::Integer(number) => number.default.map(number_value),
            Self::String(text) => text.default.clone().map(Value::String),
            Self::Boolean(boolean) => boolean.default.map(Value::Bool),
        }
    }
}

/// A setting's value as it goes to the module: numbers with a whole value lose their fraction.
fn normalise(value: &Value) -> Value {
    match value {
        Value::Number(number) if number.is_f64() => {
            number.as_f64().map_or(Value::Null, number_value)
        }
        other => other.clone(),
    }
}

/// A number the way JavaScript writes it: `4.0` as `4`.
fn number_value(value: f64) -> Value {
    if value.fract() == 0.0 && value.abs() <= MAX_EXACT_INTEGER {
        Value::from(value as i64)
    } else {
        Value::from(value)
    }
}

fn check_annotations(title: Option<&str>, description: Option<&str>) -> Result<(), &'static str> {
    if title.is_some_and(|title| title.is_empty() || utf16_len(title) > MAX_LABEL_LENGTH) {
        return Err("a title must be 1 to 80 characters");
    }
    if description.is_some_and(|description| utf16_len(description) > MAX_DESCRIPTION_LENGTH) {
        return Err("a description must be up to 500 characters");
    }
    Ok(())
}

/// A letter, then letters, digits or underscores; up to 80 characters.
fn key_is_valid(key: &str) -> bool {
    let mut bytes = key.bytes();
    key.len() <= MAX_SETTING_KEY_LENGTH
        && bytes
            .next()
            .is_some_and(|first| first.is_ascii_alphabetic())
        && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

/// `MAJOR.MINOR.PATCH`, each part digits, then optionally `-` and letters, digits, `.` and `-`;
/// at most 32 characters.
fn version_is_valid(version: &str) -> bool {
    if version.is_empty() || version.len() > MAX_VERSION_LENGTH {
        return false;
    }
    let (core, prerelease) = version
        .split_once('-')
        .map_or((version, None), |(core, prerelease)| {
            (core, Some(prerelease))
        });
    let numbers_are_valid = core.split('.').count() == 3
        && core
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()));
    let prerelease_is_valid = prerelease.is_none_or(|prerelease| {
        !prerelease.is_empty()
            && prerelease
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
    });
    numbers_are_valid && prerelease_is_valid
}

/// The length JavaScript gives a string.
fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn settings() -> Value {
        json!({
            "type": "object",
            "properties": {
                "levels": { "type": "integer", "title": "Levels", "minimum": 2, "maximum": 16, "default": 4 },
                "amount": { "type": "number", "minimum": 0, "maximum": 1 },
                "mode": { "type": "string", "enum": ["luma", "rgb"], "default": "rgb" },
                "dither": { "type": "boolean", "default": false },
                "label": { "type": "string" },
            },
            "required": ["amount"],
        })
    }

    fn manifest_with(field: &str, value: Value) -> Value {
        let mut manifest = json!({
            "name": "Posterize",
            "version": "1.0.0",
            "description": "Reduces each channel to a few levels.",
            "settings": settings(),
        });
        manifest[field] = value;
        manifest
    }

    fn parse(manifest: &Value) -> Result<Manifest, HostError> {
        Manifest::parse(manifest.to_string().as_bytes(), 16 * 1024)
    }

    fn schema() -> SettingsSchema {
        parse(&manifest_with("name", json!("Posterize")))
            .expect("valid manifest")
            .settings
    }

    #[test]
    fn reads_a_manifest_in_the_allowed_subset() {
        let manifest = parse(&manifest_with("name", json!("Posterize"))).expect("valid manifest");
        assert_eq!(manifest.name, "Posterize");
        assert_eq!(manifest.version, "1.0.0");
        assert_eq!(manifest.settings.properties.len(), 5);
        assert_eq!(manifest.settings.required, Some(vec!["amount".to_owned()]));
        assert!(matches!(
            manifest.settings.properties["levels"],
            Setting::Integer(NumberSetting {
                minimum: Some(2.0),
                maximum: Some(16.0),
                default: Some(4.0),
                ..
            })
        ));
    }

    #[test]
    fn refuses_settings_outside_the_subset() {
        let refused = [
            (
                "an unknown keyword on a setting",
                json!({ "levels": { "type": "integer", "pattern": "x" } }),
            ),
            (
                "a nested object",
                json!({ "nested": { "type": "object", "properties": {} } }),
            ),
            ("an array setting", json!({ "list": { "type": "array" } })),
            (
                "a default outside the range",
                json!({ "levels": { "type": "integer", "minimum": 2, "maximum": 16, "default": 40 } }),
            ),
            (
                "a fractional default for an integer",
                json!({ "levels": { "type": "integer", "default": 1.5 } }),
            ),
            (
                "a default outside the enum",
                json!({ "mode": { "type": "string", "enum": ["a"], "default": "b" } }),
            ),
            (
                "a minimum above the maximum",
                json!({ "amount": { "type": "number", "minimum": 2, "maximum": 1 } }),
            ),
            (
                "an enum value outside the range",
                json!({ "amount": { "type": "number", "maximum": 1, "enum": [0.5, 2] } }),
            ),
            (
                "a key that is not an identifier",
                json!({ "two words": { "type": "boolean" } }),
            ),
            (
                "a key that could reach the prototype",
                json!({ "__proto__x": { "type": "boolean" } }),
            ),
            (
                "an empty enum",
                json!({ "mode": { "type": "string", "enum": [] } }),
            ),
            (
                "a null title",
                json!({ "dither": { "type": "boolean", "title": null } }),
            ),
            (
                "an empty title",
                json!({ "dither": { "type": "boolean", "title": "" } }),
            ),
        ];
        for (label, properties) in refused {
            let manifest = manifest_with(
                "settings",
                json!({ "type": "object", "properties": properties }),
            );
            assert_eq!(
                parse(&manifest).map_err(|error| error.code()).err(),
                Some("bad_manifest"),
                "{label}"
            );
        }
    }

    #[test]
    fn refuses_unknown_keywords_undescribed_required_keys_and_too_many_settings() {
        let mut extra = settings();
        extra["additionalProperties"] = json!(false);
        assert!(parse(&manifest_with("settings", extra)).is_err());

        let mut missing = settings();
        missing["required"] = json!(["missing"]);
        assert!(parse(&manifest_with("settings", missing)).is_err());

        let mut twice = settings();
        twice["required"] = json!(["amount", "amount"]);
        assert!(parse(&manifest_with("settings", twice)).is_err());

        let many: Map<String, Value> = (0..33)
            .map(|index| (format!("s{index}"), json!({ "type": "boolean" })))
            .collect();
        let manifest = manifest_with("settings", json!({ "type": "object", "properties": many }));
        assert!(parse(&manifest).is_err());

        let without_properties = manifest_with("settings", json!({ "type": "object" }));
        assert!(parse(&without_properties).is_err());
        let not_an_object =
            manifest_with("settings", json!({ "type": "string", "properties": {} }));
        assert!(parse(&not_an_object).is_err());
    }

    #[test]
    fn refuses_manifests_without_a_usable_name_or_version_or_with_extra_fields() {
        assert!(parse(&manifest_with("name", json!("   "))).is_err());
        assert!(parse(&manifest_with("name", json!("n".repeat(61)))).is_err());
        assert!(parse(&manifest_with("name", json!("n".repeat(60)))).is_ok());
        assert!(parse(&manifest_with("version", json!("one"))).is_err());
        assert!(parse(&manifest_with("description", json!("d".repeat(501)))).is_err());
        assert!(parse(&manifest_with("author", json!("x"))).is_err());

        let mut without_description = manifest_with("name", json!("Posterize"));
        without_description
            .as_object_mut()
            .expect("an object")
            .remove("description");
        assert!(parse(&without_description).is_err());
    }

    #[test]
    fn refuses_manifests_that_are_empty_too_large_or_not_json() {
        let code = |bytes: &[u8], max: usize| {
            Manifest::parse(bytes, max)
                .map_err(|error| error.code())
                .err()
        };
        assert_eq!(code(b"", 100), Some("bad_manifest"));
        assert_eq!(code(b"not json", 100), Some("bad_manifest"));
        assert_eq!(code(b"\xff", 100), Some("bad_manifest"));
        let manifest = manifest_with("name", json!("Posterize")).to_string();
        assert_eq!(
            code(manifest.as_bytes(), manifest.len() - 1),
            Some("bad_manifest")
        );
        assert_eq!(code(manifest.as_bytes(), manifest.len()), None);
    }

    #[test]
    fn versions_are_major_minor_patch_with_an_optional_prerelease() {
        for valid in [
            "0.1.0",
            "1.2.3",
            "10.20.30",
            "1.0.0-beta",
            "1.0.0-rc.1",
            "2.0.0-a-b",
        ] {
            assert!(version_is_valid(valid), "{valid}");
        }
        let too_long = format!("1.0.0-{}", "a".repeat(27));
        for invalid in [
            "",
            "1",
            "1.0",
            "1.0.0.0",
            "1..0",
            "a.b.c",
            "1.0.0-",
            "1.0.0+build",
            "1.0.0-beta_1",
            " 1.0.0",
            too_long.as_str(),
        ] {
            assert!(!version_is_valid(invalid), "{invalid}");
        }
    }

    #[test]
    fn fills_defaults_and_keeps_the_given_values() {
        let data = schema()
            .validate(&json!({ "dither": true, "amount": 0.25 }))
            .expect("valid settings");
        assert_eq!(
            data,
            json!({ "levels": 4, "amount": 0.25, "mode": "rgb", "dither": true })
        );
    }

    #[test]
    fn returns_every_default_for_a_node_without_required_settings() {
        let mut optional = schema();
        optional.required = Some(Vec::new());
        let defaults = json!({ "levels": 4, "mode": "rgb", "dither": false });
        assert_eq!(optional.defaults(), defaults);
        assert_eq!(optional.validate(&Value::Null), Ok(defaults.clone()));
        assert_eq!(optional.validate(&json!({})), Ok(defaults));
    }

    #[test]
    fn writes_whole_numbers_without_a_fraction() {
        let data = schema()
            .validate(&json!({ "amount": 1.0, "levels": 8.0 }))
            .expect("valid settings");
        assert_eq!(
            data.to_string(),
            r#"{"amount":1,"dither":false,"levels":8,"mode":"rgb"}"#
        );
    }

    #[test]
    fn refuses_settings_that_do_not_fit() {
        let refused = [
            ("a missing required setting", json!({ "levels": 4 })),
            ("an unknown key", json!({ "amount": 0, "extra": 1 })),
            ("a number below the minimum", json!({ "amount": -0.1 })),
            ("a number above the maximum", json!({ "amount": 1.5 })),
            (
                "a fraction for an integer",
                json!({ "amount": 0, "levels": 2.5 }),
            ),
            ("text for a number", json!({ "amount": "1" })),
            (
                "a value outside the enum",
                json!({ "amount": 0, "mode": "cmyk" }),
            ),
            (
                "a number for a boolean",
                json!({ "amount": 0, "dither": 1 }),
            ),
            (
                "text that is too long",
                json!({ "amount": 0, "label": "x".repeat(1001) }),
            ),
            ("null for a number", json!({ "amount": null })),
            ("an array", json!([])),
            ("text", json!("x")),
            ("a number", json!(3)),
        ];
        let schema = schema();
        for (label, value) in refused {
            assert_eq!(
                schema.validate(&value).map_err(|error| error.code()).err(),
                Some("bad_settings"),
                "{label}"
            );
        }
    }

    #[test]
    fn lengths_count_utf16_code_units() {
        assert_eq!(utf16_len("abc"), 3);
        assert_eq!(utf16_len("é"), 1);
        assert_eq!(utf16_len("😀"), 2);
    }
}
