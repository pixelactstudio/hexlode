//! Output and encoding nodes: Convert, Compress to size, Optimize PNG, Rename, Output, Best
//! format, Responsive set, Favicon / App icons, Placeholder, Palette, Contact sheet and Images to
//! PDF.

use super::choice::choice;
use super::input::whole_entries;
use super::size::MAX_RESIZE_DIMENSION;
use crate::fields::{Fields, SettingsError};
use crate::items::{ItemFormat, ItemTypeSet, kept_types};

choice! {
    /// JPEG and AVIF chroma subsampling.
    ChromaSubsampling { Yuv420 = "420", Yuv444 = "444" }
}

/// JPEG encoder settings.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JpegSettings {
    /// 1 to 100.
    pub quality: u32,
    /// Progressive scans.
    pub progressive: bool,
    /// Chroma subsampling.
    pub chroma_subsampling: ChromaSubsampling,
}

/// WebP encoder settings.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebpSettings {
    /// 1 to 100.
    pub quality: u32,
    /// Lossless encoding.
    pub lossless: bool,
    /// 0 (fast) to 6 (small).
    pub effort: u32,
    /// Near-lossless preprocessing, 0 to 100 (100 is off).
    pub near_lossless: u32,
    /// Sharper RGB to YUV conversion.
    pub sharp_yuv: bool,
}

/// AVIF encoder settings.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvifSettings {
    /// 1 to 100.
    pub quality: u32,
    /// Lossless encoding.
    pub lossless: bool,
    /// 0 (fast) to 10 (small).
    pub effort: u32,
    /// Chroma subsampling.
    pub chroma_subsampling: ChromaSubsampling,
    /// Sharper RGB to YUV conversion.
    pub sharp_yuv: bool,
}

/// JPEG XL encoder settings.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JxlSettings {
    /// 1 to 100.
    pub quality: u32,
    /// Lossless encoding.
    pub lossless: bool,
    /// 1 (fast) to 9 (small).
    pub effort: u32,
    /// Progressive encoding.
    pub progressive: bool,
}

/// PNG encoder settings.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PngSettings {
    /// Oxipng level, 0 (fast) to 6 (small).
    pub optimisation_level: u32,
    /// Adam7 interlacing.
    pub interlace: bool,
}

/// Settings of one encoder, as Convert holds them and items remember them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EncoderSettings {
    /// JPEG.
    Jpeg(JpegSettings),
    /// WebP.
    Webp(WebpSettings),
    /// AVIF.
    Avif(AvifSettings),
    /// JPEG XL.
    Jxl(JxlSettings),
    /// PNG.
    Png(PngSettings),
    /// QOI, which has no settings.
    Qoi,
}

impl EncoderSettings {
    /// The format these settings encode.
    pub const fn format(&self) -> ItemFormat {
        match self {
            Self::Jpeg(_) => ItemFormat::Jpeg,
            Self::Webp(_) => ItemFormat::Webp,
            Self::Avif(_) => ItemFormat::Avif,
            Self::Jxl(_) => ItemFormat::Jxl,
            Self::Png(_) => ItemFormat::Png,
            Self::Qoi => ItemFormat::Qoi,
        }
    }

    /// Settings used when an image must be encoded without an encoding node, in its own format
    /// (`DEFAULT_ENCODE`). `None` for formats Hexlode does not write.
    pub fn default_for(format: ItemFormat) -> Option<Self> {
        Some(match format {
            ItemFormat::Jpeg => Self::Jpeg(JpegSettings {
                quality: 90,
                ..JpegSettings::convert_default()
            }),
            ItemFormat::Webp => Self::Webp(WebpSettings {
                quality: 90,
                ..WebpSettings::convert_default()
            }),
            ItemFormat::Avif => Self::Avif(AvifSettings {
                quality: 70,
                ..AvifSettings::convert_default()
            }),
            ItemFormat::Jxl => Self::Jxl(JxlSettings {
                quality: 90,
                ..JxlSettings::convert_default()
            }),
            ItemFormat::Png => Self::Png(PngSettings::convert_default()),
            ItemFormat::Qoi => Self::Qoi,
            _ => return None,
        })
    }

    /// The default settings of a format with the given quality, for the formats that take one.
    pub fn with_quality(format: ItemFormat, quality: u32) -> Option<Self> {
        Some(match Self::default_for(format)? {
            Self::Jpeg(settings) => Self::Jpeg(JpegSettings {
                quality,
                ..settings
            }),
            Self::Webp(settings) => Self::Webp(WebpSettings {
                quality,
                ..settings
            }),
            Self::Avif(settings) => Self::Avif(AvifSettings {
                quality,
                ..settings
            }),
            Self::Jxl(settings) => Self::Jxl(JxlSettings {
                quality,
                ..settings
            }),
            other => other,
        })
    }
}

impl JpegSettings {
    fn convert_default() -> Self {
        Self {
            quality: 82,
            progressive: true,
            chroma_subsampling: ChromaSubsampling::Yuv420,
        }
    }

    fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::convert_default();
        Ok(Self {
            quality: fields.integer("quality", defaults.quality, 1, 100)?,
            progressive: fields.boolean("progressive", defaults.progressive)?,
            chroma_subsampling: fields.choice(
                "chromaSubsampling",
                defaults.chroma_subsampling,
                ChromaSubsampling::parse,
            )?,
        })
    }
}

impl WebpSettings {
    fn convert_default() -> Self {
        Self {
            quality: 82,
            lossless: false,
            effort: 4,
            near_lossless: 100,
            sharp_yuv: false,
        }
    }

    fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::convert_default();
        Ok(Self {
            quality: fields.integer("quality", defaults.quality, 1, 100)?,
            lossless: fields.boolean("lossless", defaults.lossless)?,
            effort: fields.integer("effort", defaults.effort, 0, 6)?,
            near_lossless: fields.integer("nearLossless", defaults.near_lossless, 0, 100)?,
            sharp_yuv: fields.boolean("sharpYuv", defaults.sharp_yuv)?,
        })
    }
}

impl AvifSettings {
    fn convert_default() -> Self {
        Self {
            quality: 60,
            lossless: false,
            effort: 4,
            chroma_subsampling: ChromaSubsampling::Yuv420,
            sharp_yuv: false,
        }
    }

    fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::convert_default();
        Ok(Self {
            quality: fields.integer("quality", defaults.quality, 1, 100)?,
            lossless: fields.boolean("lossless", defaults.lossless)?,
            effort: fields.integer("effort", defaults.effort, 0, 10)?,
            chroma_subsampling: fields.choice(
                "chromaSubsampling",
                defaults.chroma_subsampling,
                ChromaSubsampling::parse,
            )?,
            sharp_yuv: fields.boolean("sharpYuv", defaults.sharp_yuv)?,
        })
    }
}

impl JxlSettings {
    fn convert_default() -> Self {
        Self {
            quality: 80,
            lossless: false,
            effort: 7,
            progressive: false,
        }
    }

    fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::convert_default();
        Ok(Self {
            quality: fields.integer("quality", defaults.quality, 1, 100)?,
            lossless: fields.boolean("lossless", defaults.lossless)?,
            effort: fields.integer("effort", defaults.effort, 1, 9)?,
            progressive: fields.boolean("progressive", defaults.progressive)?,
        })
    }
}

impl PngSettings {
    fn convert_default() -> Self {
        Self {
            optimisation_level: 2,
            interlace: false,
        }
    }

    fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::convert_default();
        Ok(Self {
            optimisation_level: fields.integer(
                "optimisationLevel",
                defaults.optimisation_level,
                0,
                6,
            )?,
            interlace: fields.boolean("interlace", defaults.interlace)?,
        })
    }
}

choice! {
    /// Convert's target: a format, or each item's own.
    ConvertFormat {
        Original = "original",
        Jpeg = "jpeg",
        Png = "png",
        Webp = "webp",
        Avif = "avif",
        Jxl = "jxl",
        Qoi = "qoi",
    }
}

impl ConvertFormat {
    /// The format, or `None` for Original.
    pub fn format(self) -> Option<ItemFormat> {
        match self {
            Self::Original => None,
            other => ItemFormat::parse(other.as_str()),
        }
    }
}

/// Convert: encodes with the encoder's real settings, or keeps each item's format.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertSettings {
    /// The target format.
    pub format: ConvertFormat,
    /// With Original: pass the item on unchanged when encoding would not make it smaller.
    pub keep_smaller: bool,
    /// JPEG settings.
    pub jpeg: JpegSettings,
    /// WebP settings.
    pub webp: WebpSettings,
    /// AVIF settings.
    pub avif: AvifSettings,
    /// JPEG XL settings.
    pub jxl: JxlSettings,
    /// PNG settings.
    pub png: PngSettings,
}

impl Default for ConvertSettings {
    fn default() -> Self {
        Self {
            format: ConvertFormat::Webp,
            keep_smaller: false,
            jpeg: JpegSettings::convert_default(),
            webp: WebpSettings::convert_default(),
            avif: AvifSettings::convert_default(),
            jxl: JxlSettings::convert_default(),
            png: PngSettings::convert_default(),
        }
    }
}

impl ConvertSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        let nested = |key: &'static str| fields.object(key);
        Ok(Self {
            format: fields.choice("format", defaults.format, ConvertFormat::parse)?,
            keep_smaller: fields.boolean("keepSmaller", defaults.keep_smaller)?,
            jpeg: JpegSettings::parse(nested("jpeg")?).map_err(|error| error.within("jpeg"))?,
            webp: WebpSettings::parse(nested("webp")?).map_err(|error| error.within("webp"))?,
            avif: AvifSettings::parse(nested("avif")?).map_err(|error| error.within("avif"))?,
            jxl: JxlSettings::parse(nested("jxl")?).map_err(|error| error.within("jxl"))?,
            png: PngSettings::parse(nested("png")?).map_err(|error| error.within("png"))?,
        })
    }

    /// The encoder settings Convert uses for a format (`encodeOptionsFor`).
    pub fn encoder_for(&self, format: ItemFormat) -> Option<EncoderSettings> {
        Some(match format {
            ItemFormat::Jpeg => EncoderSettings::Jpeg(self.jpeg.clone()),
            ItemFormat::Webp => EncoderSettings::Webp(self.webp.clone()),
            ItemFormat::Avif => EncoderSettings::Avif(self.avif.clone()),
            ItemFormat::Jxl => EncoderSettings::Jxl(self.jxl.clone()),
            ItemFormat::Png => EncoderSettings::Png(self.png.clone()),
            ItemFormat::Qoi => EncoderSettings::Qoi,
            _ => return None,
        })
    }

    /// What leaves Convert, given what enters it.
    pub fn produces(&self, input: ItemTypeSet) -> ItemTypeSet {
        match self.format.format() {
            Some(format) => ItemTypeSet::single(format),
            None if self.keep_smaller => input.union(kept_types(input)),
            None => kept_types(input),
        }
    }
}

choice! {
    /// Compress to size's target: a lossy format, or each item's own.
    CompressFormat { Original = "original", Jpeg = "jpeg", Webp = "webp", Avif = "avif", Jxl = "jxl" }
}

/// Compress to size: the highest quality that fits a target size.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressToSizeSettings {
    /// The target in kilobytes (1024 bytes), 1 to 1,000,000.
    pub target_kilobytes: f64,
    /// The format.
    pub format: CompressFormat,
}

impl Default for CompressToSizeSettings {
    fn default() -> Self {
        Self {
            target_kilobytes: 200.0,
            format: CompressFormat::Original,
        }
    }
}

impl CompressToSizeSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            target_kilobytes: fields.number(
                "targetKilobytes",
                defaults.target_kilobytes,
                1.0,
                1_000_000.0,
            )?,
            format: fields.choice("format", defaults.format, CompressFormat::parse)?,
        })
    }

    /// Kept at each format, only lossy formats and HEIC enter.
    pub fn accepts(&self) -> ItemTypeSet {
        if self.format == CompressFormat::Original {
            ItemTypeSet::of(&ItemFormat::LOSSY).with(ItemFormat::Heic)
        } else {
            ItemTypeSet::ALL_IMAGES
        }
    }

    /// What leaves, given what enters. HEIC becomes JPEG.
    pub fn produces(&self, input: ItemTypeSet) -> ItemTypeSet {
        if let Some(format) = ItemFormat::parse(self.format.as_str()) {
            return ItemTypeSet::single(format);
        }
        let lossy = input.intersect(ItemTypeSet::of(&ItemFormat::LOSSY));
        if input.contains(ItemFormat::Heic) {
            lossy.with(ItemFormat::Jpeg)
        } else {
            lossy
        }
    }
}

/// Optimize PNG: makes PNG files smaller without changing pixels.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct OptimizePngSettings {
    /// Oxipng level, 0 to 6.
    pub level: u32,
    /// Adam7 interlacing.
    pub interlace: bool,
}

impl Default for OptimizePngSettings {
    fn default() -> Self {
        Self {
            level: 2,
            interlace: false,
        }
    }
}

impl OptimizePngSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            level: fields.integer("level", defaults.level, 0, 6)?,
            interlace: fields.boolean("interlace", defaults.interlace)?,
        })
    }
}

/// The tokens a Rename template may use.
pub const RENAME_TOKENS: [&str; 4] = ["{name}", "{width}", "{height}", "{format}"];

/// Rename: names files from a template such as `{name}-{width}w`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameSettings {
    /// The template, up to 200 characters.
    pub template: String,
    /// Lowercase the result.
    pub lowercase: bool,
    /// Replace runs of white space with `-`.
    pub replace_spaces: bool,
}

impl Default for RenameSettings {
    fn default() -> Self {
        Self {
            template: "{name}".to_owned(),
            lowercase: false,
            replace_spaces: false,
        }
    }
}

impl RenameSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            template: fields.string("template", &defaults.template, 200)?,
            lowercase: fields.boolean("lowercase", defaults.lowercase)?,
            replace_spaces: fields.boolean("replaceSpaces", defaults.replace_spaces)?,
        })
    }
}

choice! {
    /// Where the browser delivers Output's files. The CLI always writes to a folder.
    OutputDestination { Zip = "zip", Folder = "folder" }
}

/// Output: saves items, passes them on, and delivers them.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputSettings {
    /// A ZIP or a folder, in the browser.
    pub destination: OutputDestination,
    /// Download the ZIP when it is ready, in the browser.
    pub auto_download: bool,
    /// The ZIP's name, up to 120 characters.
    pub archive_name: String,
}

impl Default for OutputSettings {
    fn default() -> Self {
        Self {
            destination: OutputDestination::Zip,
            auto_download: false,
            archive_name: "hexlode".to_owned(),
        }
    }
}

impl OutputSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            destination: fields.choice(
                "destination",
                defaults.destination,
                OutputDestination::parse,
            )?,
            auto_download: fields.boolean("autoDownload", defaults.auto_download)?,
            archive_name: fields.string("archiveName", &defaults.archive_name, 120)?,
        })
    }
}

choice! {
    /// A format Best format may try.
    CandidateFormat { Webp = "webp", Avif = "avif", Jpeg = "jpeg", Jxl = "jxl", Png = "png" }
}

/// Best format: encodes several formats and keeps the smallest.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BestFormatSettings {
    /// The formats to try, one to five.
    pub formats: Vec<CandidateFormat>,
    /// Quality for the lossy formats.
    pub quality: u32,
    /// Also consider the file as it arrived.
    pub keep_original: bool,
}

impl Default for BestFormatSettings {
    fn default() -> Self {
        Self {
            formats: vec![CandidateFormat::Webp, CandidateFormat::Avif],
            quality: 75,
            keep_original: false,
        }
    }
}

impl BestFormatSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        let formats = match fields.list("formats")? {
            None => defaults.formats,
            Some(values) => {
                if values.is_empty() || values.len() > 5 {
                    return Err(SettingsError::new(
                        "formats",
                        "must list one to five formats",
                    ));
                }
                values
                    .iter()
                    .enumerate()
                    .map(|(index, value)| {
                        value
                            .as_str()
                            .and_then(CandidateFormat::parse)
                            .ok_or_else(|| {
                                SettingsError::new(
                                    format!("formats.{index}"),
                                    "is not a candidate format",
                                )
                            })
                    })
                    .collect::<Result<_, _>>()?
            }
        };
        Ok(Self {
            formats,
            quality: fields.integer("quality", defaults.quality, 1, 100)?,
            keep_original: fields.boolean("keepOriginal", defaults.keep_original)?,
        })
    }

    /// What leaves, given what enters.
    pub fn produces(&self, input: ItemTypeSet) -> ItemTypeSet {
        let encoded = self
            .formats
            .iter()
            .filter_map(|format| ItemFormat::parse(format.as_str()))
            .fold(ItemTypeSet::EMPTY, ItemTypeSet::with);
        if self.keep_original {
            encoded.union(input)
        } else {
            encoded
        }
    }
}

choice! {
    /// Responsive set's format: a format, or each item's own.
    ResponsiveFormat { Original = "original", Webp = "webp", Avif = "avif", Jpeg = "jpeg", Png = "png" }
}

/// Responsive set: several widths and a ready `srcset` HTML snippet.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ResponsiveSetSettings {
    /// The widths, one to twelve, each 16 to 16,383.
    pub widths: Vec<u32>,
    /// The format.
    pub format: ResponsiveFormat,
    /// Quality for the lossy formats.
    pub quality: u32,
    /// The `sizes` attribute.
    pub sizes: String,
    /// Put before each file name in the snippet.
    pub path: String,
}

impl Default for ResponsiveSetSettings {
    fn default() -> Self {
        Self {
            widths: vec![480, 960, 1_440, 1_920],
            format: ResponsiveFormat::Webp,
            quality: 80,
            sizes: "100vw".to_owned(),
            path: String::new(),
        }
    }
}

impl ResponsiveSetSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        let widths = match fields.list("widths")? {
            None => defaults.widths,
            Some(values) => {
                if values.is_empty() || values.len() > 12 {
                    return Err(SettingsError::new(
                        "widths",
                        "must list one to twelve widths",
                    ));
                }
                whole_entries("widths", values, 16, MAX_RESIZE_DIMENSION)?
            }
        };
        Ok(Self {
            widths,
            format: fields.choice("format", defaults.format, ResponsiveFormat::parse)?,
            quality: fields.integer("quality", defaults.quality, 1, 100)?,
            sizes: fields.string("sizes", &defaults.sizes, 300)?,
            path: fields.string("path", &defaults.path, 300)?,
        })
    }

    /// What leaves, given what enters: images and the HTML snippet as text.
    pub fn produces(&self, input: ItemTypeSet) -> ItemTypeSet {
        let images = match ItemFormat::parse(self.format.as_str()) {
            Some(format) => ItemTypeSet::single(format),
            None => kept_types(input),
        };
        images.with(ItemFormat::Text)
    }
}

choice! {
    /// How a non-square image fills a square.
    SquareFit { Contain = "contain", Cover = "cover" }
}

/// Favicon / App icons: every favicon and app icon size from one image.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FaviconSettings {
    /// Fit inside the square, or fill it.
    pub fit: SquareFit,
    /// Space around the image in each icon, in percent of the icon size.
    pub padding: f64,
    /// Fills the Apple and maskable icons.
    pub background: String,
    /// The manifest's theme colour.
    pub theme_colour: String,
    /// The app name in the manifest; the image's name when empty.
    pub name: String,
    /// Put before each file name in the manifest and HTML.
    pub path: String,
}

impl Default for FaviconSettings {
    fn default() -> Self {
        Self {
            fit: SquareFit::Contain,
            padding: 0.0,
            background: "#ffffff".to_owned(),
            theme_colour: "#ffffff".to_owned(),
            name: String::new(),
            path: "/".to_owned(),
        }
    }
}

impl FaviconSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            fit: fields.choice("fit", defaults.fit, SquareFit::parse)?,
            padding: fields.number("padding", defaults.padding, 0.0, 30.0)?,
            background: fields.colour("background", &defaults.background)?,
            theme_colour: fields.colour("themeColour", &defaults.theme_colour)?,
            name: fields.string("name", &defaults.name, 80)?,
            path: fields.string("path", &defaults.path, 300)?,
        })
    }
}

choice! {
    /// The kind of placeholder.
    PlaceholderMethod { DataUri = "data-uri", Blurhash = "blurhash" }
}

/// Placeholder: a tiny blurred preview for websites, as JSON.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceholderSettings {
    /// A data URI or a BlurHash.
    pub method: PlaceholderMethod,
    /// Longest edge of the data URI image, 4 to 64.
    pub size: u32,
    /// BlurHash components across, 1 to 9.
    pub components_x: u32,
    /// BlurHash components down, 1 to 9.
    pub components_y: u32,
}

impl Default for PlaceholderSettings {
    fn default() -> Self {
        Self {
            method: PlaceholderMethod::DataUri,
            size: 16,
            components_x: 4,
            components_y: 3,
        }
    }
}

impl PlaceholderSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            method: fields.choice("method", defaults.method, PlaceholderMethod::parse)?,
            size: fields.integer("size", defaults.size, 4, 64)?,
            components_x: fields.integer("componentsX", defaults.components_x, 1, 9)?,
            components_y: fields.integer("componentsY", defaults.components_y, 1, 9)?,
        })
    }
}

choice! {
    /// How Palette writes its colours.
    PaletteFormat { Json = "json", Css = "css" }
}

/// Palette: the main colours as JSON or CSS variables.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct PaletteSettings {
    /// Colours, 1 to 16.
    pub count: u32,
    /// JSON data, or CSS as text.
    pub format: PaletteFormat,
}

impl Default for PaletteSettings {
    fn default() -> Self {
        Self {
            count: 6,
            format: PaletteFormat::Json,
        }
    }
}

impl PaletteSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            count: fields.integer("count", defaults.count, 1, 16)?,
            format: fields.choice("format", defaults.format, PaletteFormat::parse)?,
        })
    }

    /// JSON data, or text for CSS.
    pub fn produces(&self) -> ItemTypeSet {
        ItemTypeSet::single(match self.format {
            PaletteFormat::Json => ItemFormat::Json,
            PaletteFormat::Css => ItemFormat::Text,
        })
    }
}

choice! {
    /// The format of a contact sheet.
    SheetFormat { Jpeg = "jpeg", Png = "png", Webp = "webp" }
}

/// Contact sheet: many images in one grid image.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ContactSheetSettings {
    /// Columns, 1 to 20.
    pub columns: u32,
    /// The side of each square cell in pixels, 16 to 1024.
    pub cell: u32,
    /// Space between cells, 0 to 200.
    pub gap: u32,
    /// Fit inside the cell, or fill it.
    pub fit: SquareFit,
    /// The sheet's colour.
    pub background: String,
    /// Write each file name under its image.
    pub labels: bool,
    /// Rows per sheet; 0 fits as many as the size limits allow.
    pub rows: u32,
    /// The sheet's format.
    pub format: SheetFormat,
    /// The sheet's file name, up to 120 characters.
    pub name: String,
}

impl Default for ContactSheetSettings {
    fn default() -> Self {
        Self {
            columns: 4,
            cell: 320,
            gap: 8,
            fit: SquareFit::Contain,
            background: "#ffffff".to_owned(),
            labels: false,
            rows: 0,
            format: SheetFormat::Jpeg,
            name: "contact-sheet".to_owned(),
        }
    }
}

impl ContactSheetSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            columns: fields.integer("columns", defaults.columns, 1, 20)?,
            cell: fields.integer("cell", defaults.cell, 16, 1_024)?,
            gap: fields.integer("gap", defaults.gap, 0, 200)?,
            fit: fields.choice("fit", defaults.fit, SquareFit::parse)?,
            background: fields.colour("background", &defaults.background)?,
            labels: fields.boolean("labels", defaults.labels)?,
            rows: fields.integer("rows", defaults.rows, 0, 1_000)?,
            format: fields.choice("format", defaults.format, SheetFormat::parse)?,
            name: fields.string("name", &defaults.name, 120)?,
        })
    }

    /// The sheet's item type.
    pub fn produces(&self) -> ItemTypeSet {
        ItemTypeSet::single(match self.format {
            SheetFormat::Jpeg => ItemFormat::Jpeg,
            SheetFormat::Png => ItemFormat::Png,
            SheetFormat::Webp => ItemFormat::Webp,
        })
    }
}

choice! {
    /// The page size of a PDF.
    PageSize { A4 = "a4", Letter = "letter", Image = "image" }
}

choice! {
    /// How pages are turned.
    PageOrientation { Auto = "auto", Portrait = "portrait", Landscape = "landscape" }
}

choice! {
    /// How images go into a PDF.
    PdfCompression { Jpeg = "jpeg", Lossless = "lossless" }
}

/// Images to PDF: one page per image.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagesToPdfSettings {
    /// Paper size, or each page the size of its image.
    pub page_size: PageSize,
    /// Auto turns paper sideways for images wider than tall.
    pub orientation: PageOrientation,
    /// Margin in millimetres, 0 to 50.
    pub margin: f64,
    /// JPEG, or kept exact.
    pub compression: PdfCompression,
    /// JPEG quality.
    pub quality: u32,
    /// The PDF's file name, up to 120 characters.
    pub name: String,
}

impl Default for ImagesToPdfSettings {
    fn default() -> Self {
        Self {
            page_size: PageSize::A4,
            orientation: PageOrientation::Auto,
            margin: 10.0,
            compression: PdfCompression::Jpeg,
            quality: 85,
            name: "images".to_owned(),
        }
    }
}

impl ImagesToPdfSettings {
    pub(crate) fn parse(fields: Fields<'_>) -> Result<Self, SettingsError> {
        let defaults = Self::default();
        Ok(Self {
            page_size: fields.choice("pageSize", defaults.page_size, PageSize::parse)?,
            orientation: fields.choice(
                "orientation",
                defaults.orientation,
                PageOrientation::parse,
            )?,
            margin: fields.number("margin", defaults.margin, 0.0, 50.0)?,
            compression: fields.choice(
                "compression",
                defaults.compression,
                PdfCompression::parse,
            )?,
            quality: fields.integer("quality", defaults.quality, 1, 100)?,
            name: fields.string("name", &defaults.name, 120)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn convert(value: &Value) -> Result<ConvertSettings, SettingsError> {
        ConvertSettings::parse(Fields::new(value).unwrap())
    }

    #[test]
    fn convert_defaults_match_the_browser() {
        let settings = convert(&json!({})).unwrap();
        assert_eq!(
            serde_json::to_value(&settings).unwrap(),
            json!({
                "format": "webp",
                "keepSmaller": false,
                "jpeg": { "quality": 82, "progressive": true, "chromaSubsampling": "420" },
                "webp": { "quality": 82, "lossless": false, "effort": 4, "nearLossless": 100, "sharpYuv": false },
                "avif": { "quality": 60, "lossless": false, "effort": 4, "chromaSubsampling": "420", "sharpYuv": false },
                "jxl": { "quality": 80, "lossless": false, "effort": 7, "progressive": false },
                "png": { "optimisationLevel": 2, "interlace": false },
            })
        );
    }

    #[test]
    fn convert_nested_errors_name_their_path() {
        let error = convert(&json!({ "webp": { "effort": 9 } })).unwrap_err();
        assert_eq!(error.field, "webp.effort");
        let error = convert(&json!({ "jpeg": 3 })).unwrap_err();
        assert_eq!(error.field, "jpeg");
    }

    #[test]
    fn convert_produces_its_format_or_kept_formats() {
        let mut settings = convert(&json!({ "format": "avif" })).unwrap();
        let heic = ItemTypeSet::single(ItemFormat::Heic);
        assert_eq!(
            settings.produces(heic),
            ItemTypeSet::single(ItemFormat::Avif)
        );
        settings.format = ConvertFormat::Original;
        assert_eq!(settings.produces(heic), kept_types(heic));
        settings.keep_smaller = true;
        assert_eq!(settings.produces(heic), heic.union(kept_types(heic)));
    }

    #[test]
    fn default_encoders_match_default_encode() {
        let Some(EncoderSettings::Jpeg(jpeg)) = EncoderSettings::default_for(ItemFormat::Jpeg)
        else {
            panic!("JPEG has default settings");
        };
        assert_eq!(jpeg.quality, 90);
        assert!(jpeg.progressive);
        let Some(EncoderSettings::Avif(avif)) = EncoderSettings::default_for(ItemFormat::Avif)
        else {
            panic!("AVIF has default settings");
        };
        assert_eq!(avif.quality, 70);
        assert_eq!(EncoderSettings::default_for(ItemFormat::Heic), None);
        let Some(EncoderSettings::Webp(webp)) = EncoderSettings::with_quality(ItemFormat::Webp, 40)
        else {
            panic!("WebP takes a quality");
        };
        assert_eq!(webp.quality, 40);
    }

    #[test]
    fn compress_to_size_accepts_lossy_formats_when_kept() {
        let settings = CompressToSizeSettings::default();
        let accepts = settings.accepts();
        assert!(accepts.contains(ItemFormat::Heic));
        assert!(!accepts.contains(ItemFormat::Png));
        let input = ItemTypeSet::of(&[ItemFormat::Heic, ItemFormat::Webp]);
        assert_eq!(
            settings.produces(input),
            ItemTypeSet::of(&[ItemFormat::Jpeg, ItemFormat::Webp])
        );
    }

    #[test]
    fn list_settings_are_bounded() {
        let empty = json!({ "formats": [] });
        assert!(BestFormatSettings::parse(Fields::new(&empty).unwrap()).is_err());
        let widths = json!({ "widths": [8] });
        assert!(ResponsiveSetSettings::parse(Fields::new(&widths).unwrap()).is_err());
        let fine = json!({ "widths": [16, 32.0] });
        let settings = ResponsiveSetSettings::parse(Fields::new(&fine).unwrap()).unwrap();
        assert_eq!(settings.widths, [16, 32]);
    }
}
