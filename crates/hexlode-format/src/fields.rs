//! Reads node settings the way the browser's zod schemas do: a missing key takes its default,
//! `null` is refused unless the schema allows it, numbers keep their JavaScript meaning (`2.0` is
//! an integer), unknown keys are ignored, and string lengths count UTF-16 code units.

use serde_json::{Map, Value};

/// Why a setting is not valid.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("`{field}` {reason}")]
pub struct SettingsError {
    /// The setting's key, with the path of nested keys, such as `rules.0.kilobytes`.
    pub field: String,
    /// What is wrong with it.
    pub reason: String,
}

impl SettingsError {
    pub(crate) fn new(field: impl Into<String>, reason: impl Into<String>) -> Self {
        Self {
            field: field.into(),
            reason: reason.into(),
        }
    }

    /// The same error, with a parent key in front of its field.
    #[must_use]
    pub(crate) fn within(self, parent: &str) -> Self {
        Self {
            field: format!("{parent}.{}", self.field),
            reason: self.reason,
        }
    }
}

/// The length of a string as JavaScript's `length` counts it.
pub(crate) fn js_length(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The settings object of one node, or a nested object inside it.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Fields<'a> {
    map: Option<&'a Map<String, Value>>,
}

impl<'a> Fields<'a> {
    /// Settings from a value that must be an object. `null` reads as `{}`, as `parseSettings`
    /// does with `value ?? {}`.
    pub(crate) fn new(value: &'a Value) -> Result<Self, SettingsError> {
        match value {
            Value::Object(map) => Ok(Self { map: Some(map) }),
            Value::Null => Ok(Self { map: None }),
            _ => Err(SettingsError::new("settings", "must be an object")),
        }
    }

    /// No settings at all: every field takes its default.
    pub(crate) const fn empty() -> Self {
        Self { map: None }
    }

    fn get(&self, key: &str) -> Option<&'a Value> {
        self.map.and_then(|map| map.get(key))
    }

    /// A number between `min` and `max` inclusive.
    pub(crate) fn number(
        &self,
        key: &str,
        default: f64,
        min: f64,
        max: f64,
    ) -> Result<f64, SettingsError> {
        let Some(value) = self.get(key) else {
            return Ok(default);
        };
        let number = as_number(key, value)?;
        if number < min || number > max {
            return Err(SettingsError::new(
                key,
                format!("must be between {min} and {max}"),
            ));
        }
        Ok(number)
    }

    /// A number above zero, up to `max`.
    pub(crate) fn positive(&self, key: &str, default: f64, max: f64) -> Result<f64, SettingsError> {
        let number = self.number(key, default, f64::MIN, max)?;
        if number <= 0.0 {
            return Err(SettingsError::new(key, "must be above 0"));
        }
        Ok(number)
    }

    /// A whole number between `min` and `max` inclusive.
    pub(crate) fn integer(
        &self,
        key: &str,
        default: u32,
        min: u32,
        max: u32,
    ) -> Result<u32, SettingsError> {
        let Some(value) = self.get(key) else {
            return Ok(default);
        };
        whole(key, as_number(key, value)?, min, max)
    }

    /// A whole number that must be one of `allowed`.
    pub(crate) fn one_of(
        &self,
        key: &str,
        default: u32,
        allowed: &[u32],
    ) -> Result<u32, SettingsError> {
        let Some(value) = self.get(key) else {
            return Ok(default);
        };
        let refused = || SettingsError::new(key, format!("must be one of {allowed:?}"));
        let number = whole(key, as_number(key, value)?, 0, u32::MAX).map_err(|_| refused())?;
        if allowed.contains(&number) {
            Ok(number)
        } else {
            Err(refused())
        }
    }

    /// `true` or `false`.
    pub(crate) fn boolean(&self, key: &str, default: bool) -> Result<bool, SettingsError> {
        match self.get(key) {
            None => Ok(default),
            Some(Value::Bool(value)) => Ok(*value),
            Some(_) => Err(SettingsError::new(key, "must be true or false")),
        }
    }

    /// Text of at most `max` UTF-16 code units.
    pub(crate) fn string(
        &self,
        key: &str,
        default: &str,
        max: usize,
    ) -> Result<String, SettingsError> {
        match self.get(key) {
            None => Ok(default.to_owned()),
            Some(value) => string_value(key, value, 0, max),
        }
    }

    /// One of the names an enum accepts.
    pub(crate) fn choice<T>(
        &self,
        key: &str,
        default: T,
        parse: fn(&str) -> Option<T>,
    ) -> Result<T, SettingsError> {
        match self.get(key) {
            None => Ok(default),
            Some(Value::String(text)) => {
                parse(text).ok_or_else(|| SettingsError::new(key, format!("cannot be `{text}`")))
            }
            Some(_) => Err(SettingsError::new(key, "must be text")),
        }
    }

    /// A `#rrggbb` or `#rrggbbaa` colour, lowercased.
    pub(crate) fn colour(&self, key: &str, default: &str) -> Result<String, SettingsError> {
        match self.get(key) {
            None => Ok(default.to_owned()),
            Some(Value::String(text)) if is_hex_colour(text) => Ok(text.to_ascii_lowercase()),
            Some(_) => Err(SettingsError::new(
                key,
                "must be a #rrggbb or #rrggbbaa colour",
            )),
        }
    }

    /// A nested object that defaults to `{}` when missing (zod's `prefault({})`).
    pub(crate) fn object(&self, key: &str) -> Result<Fields<'a>, SettingsError> {
        match self.get(key) {
            None => Ok(Fields::empty()),
            Some(Value::Object(map)) => Ok(Fields { map: Some(map) }),
            Some(_) => Err(SettingsError::new(key, "must be an object")),
        }
    }

    /// A list, or `None` when the key is missing.
    pub(crate) fn list(&self, key: &str) -> Result<Option<&'a [Value]>, SettingsError> {
        match self.get(key) {
            None => Ok(None),
            Some(Value::Array(values)) => Ok(Some(values)),
            Some(_) => Err(SettingsError::new(key, "must be a list")),
        }
    }

    /// The raw value of a key, for settings with their own shape.
    pub(crate) fn raw(&self, key: &str) -> Option<&'a Value> {
        self.get(key)
    }
}

fn as_number(key: &str, value: &Value) -> Result<f64, SettingsError> {
    value
        .as_f64()
        .filter(|number| number.is_finite())
        .ok_or_else(|| SettingsError::new(key, "must be a number"))
}

/// A whole number from a JSON number, checked against the bounds.
pub(crate) fn whole(key: &str, number: f64, min: u32, max: u32) -> Result<u32, SettingsError> {
    if number.fract() != 0.0 {
        return Err(SettingsError::new(key, "must be a whole number"));
    }
    if number < f64::from(min) || number > f64::from(max) {
        return Err(SettingsError::new(
            key,
            format!("must be between {min} and {max}"),
        ));
    }
    Ok(number as u32)
}

/// A whole number from a JSON value.
pub(crate) fn whole_value(
    key: &str,
    value: &Value,
    min: u32,
    max: u32,
) -> Result<u32, SettingsError> {
    whole(key, as_number(key, value)?, min, max)
}

/// Text from a JSON value, between `min` and `max` UTF-16 code units long.
pub(crate) fn string_value(
    key: &str,
    value: &Value,
    min: usize,
    max: usize,
) -> Result<String, SettingsError> {
    let Value::String(text) = value else {
        return Err(SettingsError::new(key, "must be text"));
    };
    let length = js_length(text);
    if length < min || length > max {
        return Err(SettingsError::new(
            key,
            format!("must be {min} to {max} characters long"),
        ));
    }
    Ok(text.clone())
}

/// Whether text is `#` and six or eight hex digits, in either case.
pub(crate) fn is_hex_colour(text: &str) -> bool {
    let Some(digits) = text.strip_prefix('#') else {
        return false;
    };
    (digits.len() == 6 || digits.len() == 8) && digits.bytes().all(|byte| byte.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn missing_keys_take_defaults_and_unknown_keys_are_ignored() {
        let value = json!({ "unknown": 4 });
        let fields = Fields::new(&value).unwrap();
        assert_eq!(fields.integer("quality", 82, 1, 100).unwrap(), 82);
        assert!(fields.boolean("lossless", true).unwrap());
        assert_eq!(fields.string("name", "hexlode", 120).unwrap(), "hexlode");
    }

    #[test]
    fn null_is_refused_where_zod_refuses_it() {
        let value = json!({ "quality": null, "lossless": null });
        let fields = Fields::new(&value).unwrap();
        assert!(fields.integer("quality", 82, 1, 100).is_err());
        assert!(fields.boolean("lossless", false).is_err());
    }

    #[test]
    fn integers_follow_javascript_numbers() {
        let value = json!({ "a": 2.0, "b": 2.5, "c": 0, "d": 101 });
        let fields = Fields::new(&value).unwrap();
        assert_eq!(fields.integer("a", 1, 1, 100).unwrap(), 2);
        let fraction = fields.integer("b", 1, 1, 100).unwrap_err();
        assert_eq!(fraction.field, "b");
        assert!(fields.integer("c", 1, 1, 100).is_err());
        assert!(fields.integer("d", 1, 1, 100).is_err());
    }

    #[test]
    fn string_length_counts_utf16_units() {
        // One emoji is two UTF-16 code units, so two of them are four.
        let value = json!({ "text": "🙂🙂" });
        let fields = Fields::new(&value).unwrap();
        assert!(fields.string("text", "", 4).is_ok());
        assert!(fields.string("text", "", 3).is_err());
    }

    #[test]
    fn colours_are_checked_and_lowercased() {
        let value = json!({ "good": "#AABBCC", "alpha": "#aabbcc80", "bad": "#abc" });
        let fields = Fields::new(&value).unwrap();
        assert_eq!(fields.colour("good", "#ffffff").unwrap(), "#aabbcc");
        assert_eq!(fields.colour("alpha", "#ffffff").unwrap(), "#aabbcc80");
        assert!(fields.colour("bad", "#ffffff").is_err());
        assert_eq!(fields.colour("missing", "#ffffff").unwrap(), "#ffffff");
    }

    #[test]
    fn settings_must_be_an_object() {
        assert!(Fields::new(&json!([1, 2])).is_err());
        assert!(Fields::new(&json!(null)).is_ok());
    }

    #[test]
    fn literal_unions_accept_only_their_values() {
        let value = json!({ "rotate": 90, "bad": 45, "float": 90.0 });
        let fields = Fields::new(&value).unwrap();
        assert_eq!(fields.one_of("rotate", 0, &[0, 90, 180, 270]).unwrap(), 90);
        assert_eq!(fields.one_of("float", 0, &[0, 90, 180, 270]).unwrap(), 90);
        assert!(fields.one_of("bad", 0, &[0, 90, 180, 270]).is_err());
    }
}
