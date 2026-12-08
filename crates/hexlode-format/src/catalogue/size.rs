//! Size and shape nodes: Resize, Crop, Rotate / Flip, Auto-trim, Pad / Extend, Pixel-art upscale
//! and Split / Tile.

use super::choice::choice;
use crate::fields::{Fields, SettingsError};

/// The largest width or height Resize and Pixel-art upscale make.
pub const MAX_RESIZE_DIMENSION: u32 = 16_383;
/// Resize's default longest edge.
pub const DEFAULT_LONGEST_EDGE: u32 = 1_920;

choice! {
    /// What Resize measures.
    ResizeMode {
        LongestEdge = "longestEdge",
        Width = "width",
        Height = "height",
        Percent = "percent",
        Box = "box",
    }
}

choice! {
    /// How Resize fits an image into a box.
    ResizeFit { Fit = "fit", Fill = "fill", Exact = "exact" }
}

choice! {
    /// The resampling filter.
    ResizeMethod {
        Lanczos3 = "lanczos3",
        Mitchell = "mitchell",
        Catrom = "catrom",
        Triangle = "triangle",
    }
}

/// Resize: by width, height, percent or longest edge, with fit, fill or exact modes.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResizeSettings {
    /// What to measure.
    pub mode: ResizeMode,
    /// The longest edge, for `longestEdge`.
    pub longest_edge: u32,
    /// The width, for `width` and `box`.
    pub width: u32,
    /// The height, for `height` and `box`.
    pub height: u32,
    /// The scale in percent, for `percent`.
    pub percent: f64,
    /// How `box` fits the image.
    pub fit: ResizeFit,
    /// The resampling filter.
    pub method: ResizeMethod,
    /// Whether images may grow.
    pub allow_upscale: bool,
}

impl Default for ResizeSettings {
    fn default() -> Self {
        Self {
            mode: ResizeMode::LongestEdge,
            longest_edge: DEFAULT_LONGEST_EDGE,
            width: 1_920,
            height: 1_080,
            percent: 50.0,
            fit: ResizeFit::Fit,
            method: ResizeMethod::Lanczos3,
            allow_upscale: false,
        }
    }
}

impl ResizeSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        let dimension =
            |key: &str, default: u32| fields.integer(key, default, 1, MAX_RESIZE_DIMENSION);
        Ok(Self {
            mode: fields.choice("mode", defaults.mode, ResizeMode::parse)?,
            longest_edge: dimension("longestEdge", defaults.longest_edge)?,
            width: dimension("width", defaults.width)?,
            height: dimension("height", defaults.height)?,
            percent: fields.number("percent", defaults.percent, 1.0, 1_000.0)?,
            fit: fields.choice("fit", defaults.fit, ResizeFit::parse)?,
            method: fields.choice("method", defaults.method, ResizeMethod::parse)?,
            allow_upscale: fields.boolean("allowUpscale", defaults.allow_upscale)?,
        })
    }
}

choice! {
    /// An aspect ratio preset, or a custom ratio.
    Aspect {
        Square = "1:1",
        Portrait4x5 = "4:5",
        Landscape5x4 = "5:4",
        Portrait3x4 = "3:4",
        Landscape4x3 = "4:3",
        Portrait2x3 = "2:3",
        Landscape3x2 = "3:2",
        Portrait9x16 = "9:16",
        Landscape16x9 = "16:9",
        Custom = "custom",
    }
}

choice! {
    /// Where a crop, pad or watermark sits.
    Position {
        Center = "center",
        Top = "top",
        Bottom = "bottom",
        Left = "left",
        Right = "right",
        TopLeft = "top-left",
        TopRight = "top-right",
        BottomLeft = "bottom-left",
        BottomRight = "bottom-right",
    }
}

impl Position {
    /// Where something sits when `spare_x` by `spare_y` pixels are left over around it.
    pub fn place(self, spare_x: u32, spare_y: u32) -> (u32, u32) {
        let name = self.as_str();
        let x = if name.contains("left") {
            0
        } else if name.contains("right") {
            spare_x
        } else {
            spare_x / 2
        };
        let y = if name.contains("top") {
            0
        } else if name.contains("bottom") {
            spare_y
        } else {
            spare_y / 2
        };
        (x, y)
    }
}

/// Crop's settings, which Pad / Extend shares: an aspect ratio and a position.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AspectSettings {
    /// The preset, or custom.
    pub aspect: Aspect,
    /// The custom ratio's width part.
    pub custom_width: f64,
    /// The custom ratio's height part.
    pub custom_height: f64,
    /// Where the kept area sits.
    pub position: Position,
}

impl Default for AspectSettings {
    fn default() -> Self {
        Self {
            aspect: Aspect::Square,
            custom_width: 1.0,
            custom_height: 1.0,
            position: Position::Center,
        }
    }
}

impl AspectSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            aspect: fields.choice("aspect", defaults.aspect, Aspect::parse)?,
            custom_width: fields.positive("customWidth", defaults.custom_width, 1_000.0)?,
            custom_height: fields.positive("customHeight", defaults.custom_height, 1_000.0)?,
            position: fields.choice("position", defaults.position, Position::parse)?,
        })
    }

    /// The width to height ratio, preset or custom.
    pub fn ratio(&self) -> f64 {
        if self.aspect == Aspect::Custom {
            return self.custom_width / self.custom_height;
        }
        let mut parts = self
            .aspect
            .as_str()
            .split(':')
            .map(|part| part.parse::<f64>());
        match (parts.next(), parts.next()) {
            (Some(Ok(width)), Some(Ok(height))) => width / height,
            _ => 1.0,
        }
    }
}

/// Rotate / Flip: rotates and flips, including automatic rotation from the orientation tag.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RotateSettings {
    /// Turn the image upright from its camera orientation tag first.
    pub auto: bool,
    /// Clockwise quarter turns, in degrees: 0, 90, 180 or 270.
    pub rotate: u32,
    /// Mirror left to right.
    pub flip_horizontal: bool,
    /// Mirror top to bottom.
    pub flip_vertical: bool,
}

impl Default for RotateSettings {
    fn default() -> Self {
        Self {
            auto: true,
            rotate: 0,
            flip_horizontal: false,
            flip_vertical: false,
        }
    }
}

impl RotateSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            auto: fields.boolean("auto", defaults.auto)?,
            rotate: fields.one_of("rotate", defaults.rotate, &[0, 90, 180, 270])?,
            flip_horizontal: fields.boolean("flipHorizontal", defaults.flip_horizontal)?,
            flip_vertical: fields.boolean("flipVertical", defaults.flip_vertical)?,
        })
    }
}

/// Auto-trim: removes plain-colour or transparent borders.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct AutoTrimSettings {
    /// How far a colour may be from the corner's colour and still count as border, 0 to 100.
    pub tolerance: f64,
    /// Border pixels to keep on every side.
    pub padding: u32,
}

impl Default for AutoTrimSettings {
    fn default() -> Self {
        Self {
            tolerance: 10.0,
            padding: 0,
        }
    }
}

impl AutoTrimSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            tolerance: fields.number("tolerance", defaults.tolerance, 0.0, 100.0)?,
            padding: fields.integer("padding", defaults.padding, 0, 1_000)?,
        })
    }
}

choice! {
    /// What fills the space Pad / Extend adds.
    PadFill { Colour = "colour", Blur = "blur" }
}

/// Pad / Extend: adds space to reach an aspect ratio, and an optional margin.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct PadSettings {
    /// The ratio to reach and where the image sits.
    #[serde(flatten)]
    pub aspect: AspectSettings,
    /// A colour, or a blurred copy of the image.
    pub fill: PadFill,
    /// The fill colour.
    pub colour: String,
    /// Space kept around the image on every side, in percent of its longer edge.
    pub margin: f64,
}

impl Default for PadSettings {
    fn default() -> Self {
        Self {
            aspect: AspectSettings::default(),
            fill: PadFill::Colour,
            colour: "#ffffff".to_owned(),
            margin: 0.0,
        }
    }
}

impl PadSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            aspect: AspectSettings::parse(fields)?,
            fill: fields.choice("fill", defaults.fill, PadFill::parse)?,
            colour: fields.colour("colour", &defaults.colour)?,
            margin: fields.number("margin", defaults.margin, 0.0, 50.0)?,
        })
    }
}

choice! {
    /// How Pixel-art upscale enlarges.
    PixelArtMethod { Nearest = "nearest", Smooth = "smooth" }
}

/// Pixel-art upscale: enlarges pixel art 2x to 4x with sharp edges.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct PixelArtSettings {
    /// 2, 3 or 4.
    pub scale: u32,
    /// Nearest copies each pixel into a block; smooth also rounds off diagonal steps.
    pub method: PixelArtMethod,
}

impl Default for PixelArtSettings {
    fn default() -> Self {
        Self {
            scale: 2,
            method: PixelArtMethod::Nearest,
        }
    }
}

impl PixelArtSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            scale: fields.one_of("scale", defaults.scale, &[2, 3, 4])?,
            method: fields.choice("method", defaults.method, PixelArtMethod::parse)?,
        })
    }
}

/// Split / Tile: cuts one image into a grid of images.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct SplitSettings {
    /// Tiles across, 1 to 20.
    pub columns: u32,
    /// Tiles down, 1 to 20.
    pub rows: u32,
}

impl Default for SplitSettings {
    fn default() -> Self {
        Self {
            columns: 3,
            rows: 1,
        }
    }
}

impl SplitSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            columns: fields.integer("columns", defaults.columns, 1, 20)?,
            rows: fields.integer("rows", defaults.rows, 1, 20)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn fields(value: &Value) -> Fields<'_> {
        Fields::new(value).unwrap()
    }

    #[test]
    fn aspect_ratios_read_presets_and_custom_values() {
        let mut settings = AspectSettings::default();
        assert!((settings.ratio() - 1.0).abs() < f64::EPSILON);
        settings.aspect = Aspect::Landscape16x9;
        assert!((settings.ratio() - 16.0 / 9.0).abs() < f64::EPSILON);
        settings.aspect = Aspect::Custom;
        settings.custom_width = 3.0;
        settings.custom_height = 2.0;
        assert!((settings.ratio() - 1.5).abs() < f64::EPSILON);
    }

    #[test]
    fn positions_place_like_the_browser() {
        assert_eq!(Position::Center.place(11, 5), (5, 2));
        assert_eq!(Position::TopLeft.place(11, 5), (0, 0));
        assert_eq!(Position::BottomRight.place(11, 5), (11, 5));
        assert_eq!(Position::Right.place(11, 5), (11, 2));
        assert_eq!(Position::Top.place(11, 5), (5, 0));
    }

    #[test]
    fn resize_refuses_out_of_range_values() {
        assert!(ResizeSettings::parse(fields(&json!({ "width": 0 }))).is_err());
        assert!(ResizeSettings::parse(fields(&json!({ "width": 16_384 }))).is_err());
        assert!(ResizeSettings::parse(fields(&json!({ "percent": 0.5 }))).is_err());
        assert!(ResizeSettings::parse(fields(&json!({ "mode": "cover" }))).is_err());
        let settings =
            ResizeSettings::parse(fields(&json!({ "mode": "box", "fit": "fill" }))).unwrap();
        assert_eq!(settings.mode, ResizeMode::Box);
        assert_eq!(settings.fit, ResizeFit::Fill);
    }

    #[test]
    fn crop_custom_ratio_must_be_positive() {
        assert!(AspectSettings::parse(fields(&json!({ "customWidth": 0 }))).is_err());
        assert!(AspectSettings::parse(fields(&json!({ "customWidth": 0.5 }))).is_ok());
    }

    #[test]
    fn pad_writes_its_aspect_fields_at_the_top_level() {
        let value = serde_json::to_value(PadSettings::default()).unwrap();
        assert_eq!(
            value,
            json!({
                "aspect": "1:1",
                "customWidth": 1.0,
                "customHeight": 1.0,
                "position": "center",
                "fill": "colour",
                "colour": "#ffffff",
                "margin": 0.0,
            })
        );
    }

    #[test]
    fn rotate_takes_only_quarter_turns() {
        assert!(RotateSettings::parse(fields(&json!({ "rotate": 45 }))).is_err());
        assert_eq!(
            RotateSettings::parse(fields(&json!({ "rotate": 270 })))
                .unwrap()
                .rotate,
            270
        );
    }
}
