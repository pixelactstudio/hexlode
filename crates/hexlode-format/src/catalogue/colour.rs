//! Colour and look nodes: Adjust, Filters, Sharpen / Blur and Background.

use super::choice::choice;
use crate::fields::{Fields, SettingsError};

/// Adjust: brightness, contrast, saturation and exposure.
#[derive(Debug, Clone, PartialEq, Default, serde::Serialize)]
pub struct AdjustSettings {
    /// -100 to 100.
    pub brightness: f64,
    /// -100 to 100.
    pub contrast: f64,
    /// -100 to 100.
    pub saturation: f64,
    /// Stops, -3 to 3.
    pub exposure: f64,
}

impl AdjustSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let level = |key: &str| fields.number(key, 0.0, -100.0, 100.0);
        Ok(Self {
            brightness: level("brightness")?,
            contrast: level("contrast")?,
            saturation: level("saturation")?,
            exposure: fields.number("exposure", 0.0, -3.0, 3.0)?,
        })
    }
}

choice! {
    /// The look Filters applies.
    FilterLook { Grayscale = "grayscale", Sepia = "sepia", Duotone = "duotone", Invert = "invert" }
}

/// Filters: grayscale, sepia, duotone or invert.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct FiltersSettings {
    /// The look.
    pub filter: FilterLook,
    /// 0 to 100.
    pub strength: f64,
    /// Duotone's dark colour.
    pub shadows: String,
    /// Duotone's light colour.
    pub highlights: String,
}

impl Default for FiltersSettings {
    fn default() -> Self {
        Self {
            filter: FilterLook::Grayscale,
            strength: 100.0,
            shadows: "#1e1b4b".to_owned(),
            highlights: "#fbbf24".to_owned(),
        }
    }
}

impl FiltersSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            filter: fields.choice("filter", defaults.filter, FilterLook::parse)?,
            strength: fields.number("strength", defaults.strength, 0.0, 100.0)?,
            shadows: fields.colour("shadows", &defaults.shadows)?,
            highlights: fields.colour("highlights", &defaults.highlights)?,
        })
    }
}

choice! {
    /// Whether Sharpen / Blur sharpens or blurs.
    SharpenEffect { Sharpen = "sharpen", Blur = "blur" }
}

choice! {
    /// Whether the effect covers the whole image or an area.
    EffectRegion { Whole = "whole", Area = "area" }
}

/// An area as percentages of the upright image.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct PercentArea {
    /// Left edge, 0 to 100.
    pub x: f64,
    /// Top edge, 0 to 100.
    pub y: f64,
    /// Width, 0 to 100.
    pub width: f64,
    /// Height, 0 to 100.
    pub height: f64,
}

impl Default for PercentArea {
    fn default() -> Self {
        Self {
            x: 25.0,
            y: 25.0,
            width: 50.0,
            height: 50.0,
        }
    }
}

/// Sharpen / Blur: sharpens, or blurs the whole image or a region.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct SharpenBlurSettings {
    /// Sharpen or blur.
    pub effect: SharpenEffect,
    /// The blur's standard deviation in pixels, 0.5 to 100.
    pub radius: f64,
    /// Sharpening strength in percent of the detail added back, 0 to 500.
    pub amount: f64,
    /// Whole image or area.
    pub region: EffectRegion,
    /// The area, for `area`.
    pub area: PercentArea,
}

impl Default for SharpenBlurSettings {
    fn default() -> Self {
        Self {
            effect: SharpenEffect::Sharpen,
            radius: 1.0,
            amount: 100.0,
            region: EffectRegion::Whole,
            area: PercentArea::default(),
        }
    }
}

impl SharpenBlurSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        let area = fields.object("area")?;
        let percent = |key: &str, default: f64| {
            area.number(key, default, 0.0, 100.0)
                .map_err(|error| error.within("area"))
        };
        Ok(Self {
            effect: fields.choice("effect", defaults.effect, SharpenEffect::parse)?,
            radius: fields.number("radius", defaults.radius, 0.5, 100.0)?,
            amount: fields.number("amount", defaults.amount, 0.0, 500.0)?,
            region: fields.choice("region", defaults.region, EffectRegion::parse)?,
            area: PercentArea {
                x: percent("x", defaults.area.x)?,
                y: percent("y", defaults.area.y)?,
                width: percent("width", defaults.area.width)?,
                height: percent("height", defaults.area.height)?,
            },
        })
    }
}

/// Background: replaces transparency with a colour.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct BackgroundSettings {
    /// The colour behind the image.
    pub colour: String,
}

impl Default for BackgroundSettings {
    fn default() -> Self {
        Self {
            colour: "#ffffff".to_owned(),
        }
    }
}

impl BackgroundSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        Ok(Self {
            colour: fields.colour("colour", &Self::default().colour)?,
        })
    }
}
