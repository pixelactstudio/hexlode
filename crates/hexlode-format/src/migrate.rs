//! Migrations between pipeline file versions. Each one upgrades a file from the version it is
//! keyed by to the next version, on the file as plain JSON, before its structure is checked.

use serde_json::{Map, Value};

/// Upgrades a file by one version.
pub(crate) type Migration = fn(Map<String, Value>) -> Map<String, Value>;

/// The migration from `version` to the next version, if one exists.
pub(crate) fn migration(version: f64) -> Option<Migration> {
    if version.to_bits() == 1.0_f64.to_bits() {
        Some(one_to_two)
    } else {
        None
    }
}

/// Version 2 adds the optional `tool` and `requires` fields; a version 1 file has neither.
fn one_to_two(mut file: Map<String, Value>) -> Map<String, Value> {
    file.insert("version".to_owned(), Value::from(2));
    file
}

/// A JSON value read as JavaScript's `Number()` reads it, which is how the browser reads a
/// file's version: a missing value is `NaN`, `null` is 0, `true` is 1, and text is parsed.
pub(crate) fn js_number(value: Option<&Value>) -> f64 {
    match value {
        None | Some(Value::Array(_) | Value::Object(_)) => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(flag)) => f64::from(u8::from(*flag)),
        Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(text)) => js_number_text(text),
    }
}

/// Text read as JavaScript's `Number()` reads it: surrounding white space is ignored and empty
/// text is 0.
pub(crate) fn js_number_text(text: &str) -> f64 {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return 0.0;
    }
    let finite = trimmed
        .bytes()
        .all(|byte| byte.is_ascii_digit() || matches!(byte, b'.' | b'-' | b'+' | b'e' | b'E'));
    if !finite {
        return f64::NAN;
    }
    trimmed.parse().unwrap_or(f64::NAN)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_read_like_javascript() {
        assert!(js_number(None).is_nan());
        assert!(js_number(Some(&json!([]))).is_nan());
        assert!(js_number(Some(&Value::Null)).abs() < f64::EPSILON);
        assert!((js_number(Some(&json!(true))) - 1.0).abs() < f64::EPSILON);
        assert!((js_number(Some(&json!(" 2 "))) - 2.0).abs() < f64::EPSILON);
        assert!(js_number(Some(&json!(""))).abs() < f64::EPSILON);
        assert!(js_number(Some(&json!("two"))).is_nan());
        assert!(js_number(Some(&json!("inf"))).is_nan());
        assert!((js_number(Some(&json!(1.5))) - 1.5).abs() < f64::EPSILON);
    }

    #[test]
    fn version_one_becomes_version_two() {
        let migrate = migration(1.0).unwrap();
        let mut file = Map::new();
        file.insert("version".to_owned(), json!(1));
        file.insert("name".to_owned(), json!("kept"));
        let migrated = migrate(file);
        assert_eq!(migrated["version"], json!(2));
        assert_eq!(migrated["name"], json!("kept"));
        assert!(migration(0.0).is_none());
        assert!(migration(2.0).is_none());
    }
}
