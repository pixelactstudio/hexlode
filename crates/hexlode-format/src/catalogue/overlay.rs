//! Overlay nodes: Text watermark, Image watermark and Border / Rounded corners.

use serde_json::Value;

use super::choice::choice;
use super::size::Position;
use crate::fields::{Fields, SettingsError, string_value, whole_value};

choice! {
    /// The typeface of a text watermark.
    WatermarkFont { SansSerif = "sans-serif", Serif = "serif", Monospace = "monospace" }
}

/// Text watermark: text with position, size, opacity and an optional repeated tile.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct TextWatermarkSettings {
    /// The text, up to 200 characters.
    pub text: String,
    /// Where the text sits.
    pub position: Position,
    /// Font size in percent of the image's shorter edge.
    pub size: f64,
    /// 0 to 100.
    pub opacity: f64,
    /// The text colour.
    pub colour: String,
    /// The typeface.
    pub font: WatermarkFont,
    /// Bold text.
    pub bold: bool,
    /// Space between the text and the edge, in percent of the shorter edge.
    pub margin: f64,
    /// Repeat the text across the whole image.
    pub tile: bool,
    /// Rotation of tiled text in degrees.
    pub angle: f64,
}

impl Default for TextWatermarkSettings {
    fn default() -> Self {
        Self {
            text: "© Your name".to_owned(),
            position: Position::BottomRight,
            size: 4.0,
            opacity: 60.0,
            colour: "#ffffff".to_owned(),
            font: WatermarkFont::SansSerif,
            bold: true,
            margin: 3.0,
            tile: false,
            angle: -30.0,
        }
    }
}

impl TextWatermarkSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            text: fields.string("text", &defaults.text, 200)?,
            position: fields.choice("position", defaults.position, Position::parse)?,
            size: fields.number("size", defaults.size, 1.0, 50.0)?,
            opacity: fields.number("opacity", defaults.opacity, 0.0, 100.0)?,
            colour: fields.colour("colour", &defaults.colour)?,
            font: fields.choice("font", defaults.font, WatermarkFont::parse)?,
            bold: fields.boolean("bold", defaults.bold)?,
            margin: fields.number("margin", defaults.margin, 0.0, 50.0)?,
            tile: fields.boolean("tile", defaults.tile)?,
            angle: fields.number("angle", defaults.angle, -90.0, 90.0)?,
        })
    }
}

/// The largest watermark logo, in bytes. Logos live in the pipeline itself.
pub const MAX_LOGO_BYTES: usize = 512 * 1024;
/// The longest base64 text of a logo.
pub const MAX_LOGO_DATA_LENGTH: usize = MAX_LOGO_BYTES.div_ceil(3) * 4;

/// A watermark logo kept in the pipeline file.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Logo {
    /// The logo's file name.
    pub name: String,
    /// The logo file in base64.
    pub data: String,
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
}

impl Logo {
    fn parse(value: &Value) -> Result<Self, SettingsError> {
        let Value::Object(map) = value else {
            return Err(SettingsError::new("logo", "must be an object or null"));
        };
        let field = |key: &str| map.get(key).unwrap_or(&Value::Null);
        let parse = || -> Result<Self, SettingsError> {
            Ok(Self {
                name: string_value("name", field("name"), 0, 200)?,
                data: string_value("data", field("data"), 0, MAX_LOGO_DATA_LENGTH)?,
                width: whole_value("width", field("width"), 1, u32::MAX)?,
                height: whole_value("height", field("height"), 1, u32::MAX)?,
            })
        };
        parse().map_err(|error| error.within("logo"))
    }
}

/// Image watermark: a logo with position, scale and opacity.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct ImageWatermarkSettings {
    /// The logo, or none yet.
    pub logo: Option<Logo>,
    /// Where the logo sits.
    pub position: Position,
    /// Logo width in percent of the image width.
    pub scale: f64,
    /// 0 to 100.
    pub opacity: f64,
    /// Space between the logo and the edge, in percent of the shorter edge.
    pub margin: f64,
}

impl Default for ImageWatermarkSettings {
    fn default() -> Self {
        Self {
            logo: None,
            position: Position::BottomRight,
            scale: 20.0,
            opacity: 80.0,
            margin: 3.0,
        }
    }
}

impl ImageWatermarkSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        let logo = match fields.raw("logo") {
            None | Some(Value::Null) => None,
            Some(value) => Some(Logo::parse(value)?),
        };
        Ok(Self {
            logo,
            position: fields.choice("position", defaults.position, Position::parse)?,
            scale: fields.number("scale", defaults.scale, 1.0, 100.0)?,
            opacity: fields.number("opacity", defaults.opacity, 0.0, 100.0)?,
            margin: fields.number("margin", defaults.margin, 0.0, 50.0)?,
        })
    }
}

choice! {
    /// Whether Border measures in percent of the shorter edge or in pixels.
    BorderUnit { Percent = "percent", Pixels = "pixels" }
}

choice! {
    /// What shows outside rounded corners.
    CornerFill { Transparent = "transparent", Colour = "colour" }
}

/// Border / Rounded corners: adds a frame or rounds the corners.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BorderSettings {
    /// Percent of the shorter edge, or pixels.
    pub unit: BorderUnit,
    /// The frame's width, 0 to 1000.
    pub border: f64,
    /// The frame's colour.
    pub border_colour: String,
    /// The corner radius, 0 to 1000.
    pub radius: f64,
    /// What shows outside rounded corners.
    pub corners: CornerFill,
    /// The colour outside rounded corners, for `colour`.
    pub corner_colour: String,
}

impl Default for BorderSettings {
    fn default() -> Self {
        Self {
            unit: BorderUnit::Percent,
            border: 3.0,
            border_colour: "#ffffff".to_owned(),
            radius: 0.0,
            corners: CornerFill::Transparent,
            corner_colour: "#ffffff".to_owned(),
        }
    }
}

impl BorderSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            unit: fields.choice("unit", defaults.unit, BorderUnit::parse)?,
            border: fields.number("border", defaults.border, 0.0, 1_000.0)?,
            border_colour: fields.colour("borderColour", &defaults.border_colour)?,
            radius: fields.number("radius", defaults.radius, 0.0, 1_000.0)?,
            corners: fields.choice("corners", defaults.corners, CornerFill::parse)?,
            corner_colour: fields.colour("cornerColour", &defaults.corner_colour)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn logos_are_null_by_default_and_checked_when_present() {
        let empty = json!({});
        let settings = ImageWatermarkSettings::parse(Fields::new(&empty).unwrap()).unwrap();
        assert_eq!(settings.logo, None);
        let null = json!({ "logo": null });
        assert!(ImageWatermarkSettings::parse(Fields::new(&null).unwrap()).is_ok());
        let logo =
            json!({ "logo": { "name": "logo.png", "data": "AAAA", "width": 10, "height": 4 } });
        let settings = ImageWatermarkSettings::parse(Fields::new(&logo).unwrap()).unwrap();
        assert_eq!(settings.logo.map(|logo| logo.width), Some(10));
        let missing = json!({ "logo": { "name": "logo.png", "data": "AAAA", "width": 10 } });
        let error = ImageWatermarkSettings::parse(Fields::new(&missing).unwrap()).unwrap_err();
        assert_eq!(error.field, "logo.height");
    }

    #[test]
    fn logo_data_is_bounded() {
        assert_eq!(MAX_LOGO_DATA_LENGTH, 699_052);
    }
}
