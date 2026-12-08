//! Colours in node settings and the browser's number rules (`colour.ts`).

use serde_json::Value;

use crate::error::NodeError;

/// Red, green, blue and alpha, 0 to 255 each.
pub(crate) type Rgba = [u8; 4];

/// The error code of a colour setting that is not `#rrggbb` or `#rrggbbaa`. Settings are checked
/// when the pipeline is read, so a node only meets this for settings made in code.
pub(crate) const INVALID_COLOUR: &str = "invalid_colour";

/// `#rrggbb`, or `#rrggbbaa` with an alpha byte (`rgbaOf`).
pub(crate) fn rgba_of(hex: &str) -> Result<Rgba, NodeError> {
    let invalid = || NodeError::new(INVALID_COLOUR, format!("{hex} is not a colour."));
    let digits = hex.strip_prefix('#').ok_or_else(invalid)?;
    if !(digits.len() == 6 || digits.len() == 8)
        || !digits.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(invalid());
    }
    let byte = |at: usize| {
        digits
            .get(at..at + 2)
            .and_then(|pair| u8::from_str_radix(pair, 16).ok())
            .ok_or_else(invalid)
    };
    let alpha = if digits.len() == 8 { byte(6)? } else { 255 };
    Ok([byte(0)?, byte(2)?, byte(4)?, alpha])
}

/// `#rrggbb` from channel values, each rounded with `Math.round` (`hexOf`).
pub(crate) fn hex_of(red: f64, green: f64, blue: f64) -> String {
    let channel = |value: f64| js_round(value).clamp(0.0, 255.0) as u8;
    format!(
        "#{:02x}{:02x}{:02x}",
        channel(red),
        channel(green),
        channel(blue)
    )
}

/// Relative luminance weights of sRGB (Rec. 709), applied to the stored values (`lumaOf`).
pub(crate) fn luma_of(red: f64, green: f64, blue: f64) -> f64 {
    0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/// A number as a `Uint8ClampedArray` stores it: clamped to 0..=255, rounded half to even, and
/// 0 for `NaN`.
pub(crate) fn clamped(value: f64) -> u8 {
    if value.is_nan() {
        return 0;
    }
    value.clamp(0.0, 255.0).round_ties_even() as u8
}

/// `Math.round`: the nearest integer, with halves rounded up.
pub(crate) fn js_round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

/// A number as `JSON.stringify` writes it: whole numbers without a fraction, and `null` for
/// values JSON cannot hold.
pub(crate) fn js_number(value: f64) -> Value {
    const SAFE: f64 = 9_007_199_254_740_991.0;
    if value.is_finite() && value.fract() == 0.0 && value.abs() <= SAFE {
        Value::from(value as i64)
    } else {
        Value::from(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_read_with_and_without_alpha() {
        assert_eq!(rgba_of("#1e1b4b").unwrap(), [0x1e, 0x1b, 0x4b, 255]);
        assert_eq!(rgba_of("#ffffff80").unwrap(), [255, 255, 255, 0x80]);
        assert_eq!(rgba_of("#abc").unwrap_err().code, INVALID_COLOUR);
        assert!(rgba_of("ffffff").is_err());
        assert!(rgba_of("#gggggg").is_err());
    }

    #[test]
    fn hex_rounds_half_up() {
        assert_eq!(hex_of(254.5, 0.4, 15.0), "#ff000f");
        assert_eq!(hex_of(0.5, 1.49, 300.0), "#0101ff");
    }

    #[test]
    fn clamped_values_round_half_to_even() {
        assert_eq!(clamped(0.5), 0);
        assert_eq!(clamped(1.5), 2);
        assert_eq!(clamped(2.5), 2);
        assert_eq!(clamped(2.6), 3);
        assert_eq!(clamped(-4.0), 0);
        assert_eq!(clamped(300.0), 255);
        assert_eq!(clamped(f64::NAN), 0);
    }

    #[test]
    fn js_round_rounds_half_up() {
        assert!((js_round(2.5) - 3.0).abs() < f64::EPSILON);
        assert!((js_round(-2.5) + 2.0).abs() < f64::EPSILON);
        assert!((js_round(2.49) - 2.0).abs() < f64::EPSILON);
    }

    #[test]
    fn numbers_print_like_json_stringify() {
        assert_eq!(js_number(1.0).to_string(), "1");
        assert_eq!(js_number(0.25).to_string(), "0.25");
        assert_eq!(js_number(-12.5).to_string(), "-12.5");
        assert_eq!(js_number(f64::NAN), Value::Null);
        assert_eq!(js_number(f64::INFINITY), Value::Null);
    }
}
