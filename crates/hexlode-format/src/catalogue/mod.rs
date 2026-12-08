//! The node catalogue: every node type with its label, category, description, settings (with the
//! browser's defaults), ports, and the item types it accepts and produces. Both engines read this
//! contract; an engine adds behaviour by running the node, never by changing what is declared here.
//!
//! Mirrors the node definitions in `packages/format/src/catalogue/`, in registry order.

mod choice;
pub mod colour;
pub mod input;
pub mod metadata;
pub mod output;
pub mod overlay;
pub mod size;

use serde::Serialize;
use serde_json::{Map, Value};

use crate::constants::CUSTOM_NODE_PREFIX;
use crate::fields::{Fields, SettingsError};
use crate::items::{ItemFormat, ItemTypeSet, kept_types};

pub use colour::{AdjustSettings, BackgroundSettings, FiltersSettings, SharpenBlurSettings};
pub use input::{DeduplicateSettings, FilterCondition, FilterRule, FilterSettings, NoSettings};
pub use metadata::{SetCopyrightSettings, StripMetadataSettings, StripMode};
pub use output::{
    BestFormatSettings, CompressToSizeSettings, ContactSheetSettings, ConvertSettings,
    EncoderSettings, FaviconSettings, ImagesToPdfSettings, OptimizePngSettings, OutputSettings,
    PaletteSettings, PlaceholderSettings, RenameSettings, ResponsiveSetSettings,
};
pub use overlay::{BorderSettings, ImageWatermarkSettings, TextWatermarkSettings};
pub use size::{
    AspectSettings, AutoTrimSettings, PadSettings, PixelArtSettings, ResizeSettings,
    RotateSettings, SplitSettings,
};

/// The id of the single output port most nodes have.
pub const OUTPUT_PORT_ID: &str = "out";

/// Where a node sits in the node library.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeCategory {
    /// Input and routing.
    Input,
    /// Size and shape.
    Size,
    /// Colour and look.
    Colour,
    /// Overlays.
    Overlay,
    /// Metadata.
    Metadata,
    /// Output and encoding.
    Output,
}

/// How a node takes its items.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeMode {
    /// Runs once per item.
    Each,
    /// A combining node: waits for every upstream item and runs once.
    All,
}

/// An output port of a node.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Port {
    /// The id connections name as `sourcePort`.
    pub id: String,
    /// The label people read.
    pub label: String,
}

impl Port {
    /// A port with this id and label.
    pub fn new(id: &str, label: &str) -> Self {
        Self {
            id: id.to_owned(),
            label: label.to_owned(),
        }
    }

    fn output() -> Vec<Self> {
        vec![Self::new(OUTPUT_PORT_ID, "Output")]
    }
}

/// What a node type is, apart from its settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeInfo {
    /// The type the pipeline file names, such as `resize`.
    #[serde(rename = "type")]
    pub node_type: &'static str,
    /// The name people read.
    pub label: &'static str,
    /// Where it sits in the node library.
    pub category: NodeCategory,
    /// What it does, in one sentence.
    pub description: &'static str,
    /// Nodes without an input start a pipeline (Files).
    pub has_input: bool,
    /// Per item, or combining.
    pub mode: NodeMode,
    /// Output nodes and other nodes with side effects are never served from a step cache.
    pub cacheable: bool,
    /// Output nodes deliver the items they saved once no more items can arrive.
    pub delivers: bool,
    /// Settings holding text people typed. Never sent to analytics.
    pub private_settings: &'static [&'static str],
    /// The batch (phase) the node shipped in.
    pub batch: u8,
}

const fn node(
    node_type: &'static str,
    label: &'static str,
    category: NodeCategory,
    batch: u8,
    description: &'static str,
) -> NodeInfo {
    NodeInfo {
        node_type,
        label,
        category,
        description,
        has_input: true,
        mode: NodeMode::Each,
        cacheable: true,
        delivers: false,
        private_settings: &[],
        batch,
    }
}

const fn combining(mut info: NodeInfo) -> NodeInfo {
    info.mode = NodeMode::All;
    info
}

const fn private(mut info: NodeInfo, settings: &'static [&'static str]) -> NodeInfo {
    info.private_settings = settings;
    info
}

/// Every built-in node type, in the browser registry's order.
pub static CATALOGUE: &[NodeInfo] = &[
    NodeInfo {
        has_input: false,
        ..node(
            "files",
            "Files",
            NodeCategory::Input,
            1,
            "Takes dropped files or a folder. Starts every pipeline.",
        )
    },
    node(
        "filter",
        "Filter",
        NodeCategory::Input,
        1,
        "Routes items by rules on format, file size, dimensions, orientation or transparency. Each rule has its own output, plus an output for everything else.",
    ),
    node(
        "inspect",
        "Inspect",
        NodeCategory::Input,
        1,
        "Shows format, dimensions, size and metadata per item. Passes items through unchanged.",
    ),
    node(
        "resize",
        "Resize",
        NodeCategory::Size,
        1,
        "Resizes by width, height, percent or longest edge, with fit, fill or exact modes and a choice of resampling method.",
    ),
    node(
        "crop",
        "Crop",
        NodeCategory::Size,
        1,
        "Crops to an aspect preset (1:1, 4:5, 16:9 and others), from the centre or a chosen position. Turns images upright first.",
    ),
    node(
        "rotate",
        "Rotate / Flip",
        NodeCategory::Size,
        1,
        "Rotates and flips, including automatic rotation from the camera orientation tag.",
    ),
    node(
        "strip-metadata",
        "Strip metadata",
        NodeCategory::Metadata,
        1,
        "Removes all metadata, only location data, or everything except copyright.",
    ),
    node(
        "convert",
        "Convert",
        NodeCategory::Output,
        1,
        "Encodes to WebP, AVIF, JPEG, JPEG XL, PNG or QOI with the encoder’s real settings.",
    ),
    node(
        "compress-to-size",
        "Compress to size",
        NodeCategory::Output,
        1,
        "Finds the highest quality that fits a target size such as 200 KB.",
    ),
    node(
        "optimize-png",
        "Optimize PNG",
        NodeCategory::Output,
        1,
        "Makes PNG files smaller without changing pixels.",
    ),
    private(
        node(
            "rename",
            "Rename",
            NodeCategory::Output,
            1,
            "Names files from a template such as {name}-{width}w. Output numbers duplicate names.",
        ),
        &["template"],
    ),
    NodeInfo {
        cacheable: false,
        delivers: true,
        ..private(
            node(
                "output",
                "Output",
                NodeCategory::Output,
                1,
                "Saves items, passes them on, and delivers a ZIP or folder.",
            ),
            &["archiveName"],
        )
    },
    node(
        "compare",
        "Compare",
        NodeCategory::Output,
        1,
        "Shows a before and after slider and the size difference. Passes items through.",
    ),
    combining(node(
        "deduplicate",
        "Deduplicate",
        NodeCategory::Input,
        2,
        "Drops exact duplicates, or near duplicates by image fingerprint.",
    )),
    node(
        "auto-trim",
        "Auto-trim",
        NodeCategory::Size,
        2,
        "Removes plain-colour or transparent borders.",
    ),
    node(
        "pad",
        "Pad / Extend",
        NodeCategory::Size,
        2,
        "Adds space to reach an aspect ratio, and an optional margin, filled with a colour or a blurred copy of the image.",
    ),
    node(
        "pixel-art",
        "Pixel-art upscale",
        NodeCategory::Size,
        2,
        "Enlarges pixel art 2x to 4x with sharp edges.",
    ),
    node(
        "split",
        "Split / Tile",
        NodeCategory::Size,
        2,
        "Cuts one image into a grid of images.",
    ),
    node(
        "adjust",
        "Adjust",
        NodeCategory::Colour,
        2,
        "Changes brightness, contrast, saturation and exposure.",
    ),
    node(
        "filters",
        "Filters",
        NodeCategory::Colour,
        2,
        "Applies grayscale, sepia, duotone or invert.",
    ),
    node(
        "sharpen-blur",
        "Sharpen / Blur",
        NodeCategory::Colour,
        2,
        "Sharpens, or blurs the whole image or a region.",
    ),
    node(
        "background",
        "Background",
        NodeCategory::Colour,
        2,
        "Replaces transparency with a colour.",
    ),
    private(
        node(
            "text-watermark",
            "Text watermark",
            NodeCategory::Overlay,
            2,
            "Places text with position, size, opacity and an optional repeated tile.",
        ),
        &["text"],
    ),
    private(
        node(
            "image-watermark",
            "Image watermark",
            NodeCategory::Overlay,
            2,
            "Places a logo (PNG, WebP or SVG) with position, scale and opacity.",
        ),
        &["logo"],
    ),
    node(
        "border",
        "Border / Rounded corners",
        NodeCategory::Overlay,
        2,
        "Adds a frame or rounds the corners.",
    ),
    private(
        node(
            "set-copyright",
            "Set copyright / author",
            NodeCategory::Metadata,
            3,
            "Writes author and copyright fields. Empty fields stay as they are.",
        ),
        &["artist", "copyright"],
    ),
    node(
        "best-format",
        "Best format",
        NodeCategory::Output,
        3,
        "Encodes several formats and keeps the smallest.",
    ),
    private(
        node(
            "responsive-set",
            "Responsive set",
            NodeCategory::Output,
            3,
            "Makes several widths and a ready srcset HTML snippet.",
        ),
        &["sizes", "path"],
    ),
    private(
        node(
            "favicon",
            "Favicon / App icons",
            NodeCategory::Output,
            3,
            "Makes every favicon and app icon size from one image.",
        ),
        &["name", "path"],
    ),
    node(
        "placeholder",
        "Placeholder",
        NodeCategory::Output,
        3,
        "Generates a tiny blurred preview code for websites.",
    ),
    node(
        "palette",
        "Palette",
        NodeCategory::Output,
        3,
        "Extracts the main colours as JSON or CSS variables.",
    ),
    private(
        combining(node(
            "contact-sheet",
            "Contact sheet",
            NodeCategory::Output,
            3,
            "Combines many images into one grid image.",
        )),
        &["name"],
    ),
    private(
        combining(node(
            "images-to-pdf",
            "Images to PDF",
            NodeCategory::Output,
            3,
            "Combines images into one PDF.",
        )),
        &["name"],
    ),
];

/// What a custom node is, apart from its settings: a sandboxed WebAssembly module that turns
/// one image's pixels into new pixels.
pub static CUSTOM_NODE: NodeInfo = node(
    "custom",
    "Custom node",
    NodeCategory::Colour,
    4,
    "Runs a WebAssembly module on each image.",
);

/// The catalogue entry of a built-in node type.
pub fn node_info(node_type: &str) -> Option<&'static NodeInfo> {
    if is_custom_type(node_type) {
        return Some(&CUSTOM_NODE);
    }
    CATALOGUE.iter().find(|info| info.node_type == node_type)
}

/// The SHA-256 in a `custom:<sha256>` type, when the type has that shape.
pub fn custom_sha256(node_type: &str) -> Option<&str> {
    let hash = node_type.strip_prefix(CUSTOM_NODE_PREFIX)?;
    let valid = hash.len() == 64
        && hash
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte));
    valid.then_some(hash)
}

fn is_custom_type(node_type: &str) -> bool {
    custom_sha256(node_type).is_some()
}

/// A custom node's settings, kept as JSON until its module's manifest checks them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CustomSettings {
    /// `custom:<sha256>`.
    pub node_type: String,
    /// The settings object.
    pub settings: Map<String, Value>,
}

impl CustomSettings {
    /// The module's SHA-256.
    pub fn sha256(&self) -> &str {
        custom_sha256(&self.node_type).unwrap_or_default()
    }
}

/// A node's parsed settings: one variant per node type.
#[derive(Debug, Clone, PartialEq)]
pub enum NodeSettings {
    /// Files.
    Files(NoSettings),
    /// Filter.
    Filter(FilterSettings),
    /// Inspect.
    Inspect(NoSettings),
    /// Resize.
    Resize(ResizeSettings),
    /// Crop.
    Crop(AspectSettings),
    /// Rotate / Flip.
    Rotate(RotateSettings),
    /// Strip metadata.
    StripMetadata(StripMetadataSettings),
    /// Convert.
    Convert(ConvertSettings),
    /// Compress to size.
    CompressToSize(CompressToSizeSettings),
    /// Optimize PNG.
    OptimizePng(OptimizePngSettings),
    /// Rename.
    Rename(RenameSettings),
    /// Output.
    Output(OutputSettings),
    /// Compare.
    Compare(NoSettings),
    /// Deduplicate.
    Deduplicate(DeduplicateSettings),
    /// Auto-trim.
    AutoTrim(AutoTrimSettings),
    /// Pad / Extend.
    Pad(PadSettings),
    /// Pixel-art upscale.
    PixelArt(PixelArtSettings),
    /// Split / Tile.
    Split(SplitSettings),
    /// Adjust.
    Adjust(AdjustSettings),
    /// Filters.
    Filters(FiltersSettings),
    /// Sharpen / Blur.
    SharpenBlur(SharpenBlurSettings),
    /// Background.
    Background(BackgroundSettings),
    /// Text watermark.
    TextWatermark(TextWatermarkSettings),
    /// Image watermark.
    ImageWatermark(ImageWatermarkSettings),
    /// Border / Rounded corners.
    Border(BorderSettings),
    /// Set copyright / author.
    SetCopyright(SetCopyrightSettings),
    /// Best format.
    BestFormat(BestFormatSettings),
    /// Responsive set.
    ResponsiveSet(ResponsiveSetSettings),
    /// Favicon / App icons.
    Favicon(FaviconSettings),
    /// Placeholder.
    Placeholder(PlaceholderSettings),
    /// Palette.
    Palette(PaletteSettings),
    /// Contact sheet.
    ContactSheet(ContactSheetSettings),
    /// Images to PDF.
    ImagesToPdf(ImagesToPdfSettings),
    /// A custom node.
    Custom(CustomSettings),
}

/// Why a node's settings cannot be read.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum NodeSettingsError {
    /// The type is not in the catalogue.
    #[error("unknown node type `{0}`")]
    UnknownType(String),
    /// A setting is not valid.
    #[error(transparent)]
    Invalid(#[from] SettingsError),
}

impl NodeSettings {
    /// Parses a node's settings with the browser's defaults and limits.
    pub fn parse(node_type: &str, value: &Value) -> Result<Self, NodeSettingsError> {
        let fields = Fields::new(value)?;
        Ok(match node_type {
            "files" => Self::Files(NoSettings {}),
            "filter" => Self::Filter(FilterSettings::parse(fields)?),
            "inspect" => Self::Inspect(NoSettings {}),
            "resize" => Self::Resize(ResizeSettings::parse(fields)?),
            "crop" => Self::Crop(AspectSettings::parse(fields)?),
            "rotate" => Self::Rotate(RotateSettings::parse(fields)?),
            "strip-metadata" => Self::StripMetadata(StripMetadataSettings::parse(fields)?),
            "convert" => Self::Convert(ConvertSettings::parse(fields)?),
            "compress-to-size" => Self::CompressToSize(CompressToSizeSettings::parse(fields)?),
            "optimize-png" => Self::OptimizePng(OptimizePngSettings::parse(fields)?),
            "rename" => Self::Rename(RenameSettings::parse(fields)?),
            "output" => Self::Output(OutputSettings::parse(fields)?),
            "compare" => Self::Compare(NoSettings {}),
            "deduplicate" => Self::Deduplicate(DeduplicateSettings::parse(fields)?),
            "auto-trim" => Self::AutoTrim(AutoTrimSettings::parse(fields)?),
            "pad" => Self::Pad(PadSettings::parse(fields)?),
            "pixel-art" => Self::PixelArt(PixelArtSettings::parse(fields)?),
            "split" => Self::Split(SplitSettings::parse(fields)?),
            "adjust" => Self::Adjust(AdjustSettings::parse(fields)?),
            "filters" => Self::Filters(FiltersSettings::parse(fields)?),
            "sharpen-blur" => Self::SharpenBlur(SharpenBlurSettings::parse(fields)?),
            "background" => Self::Background(BackgroundSettings::parse(fields)?),
            "text-watermark" => Self::TextWatermark(TextWatermarkSettings::parse(fields)?),
            "image-watermark" => Self::ImageWatermark(ImageWatermarkSettings::parse(fields)?),
            "border" => Self::Border(BorderSettings::parse(fields)?),
            "set-copyright" => Self::SetCopyright(SetCopyrightSettings::parse(fields)?),
            "best-format" => Self::BestFormat(BestFormatSettings::parse(fields)?),
            "responsive-set" => Self::ResponsiveSet(ResponsiveSetSettings::parse(fields)?),
            "favicon" => Self::Favicon(FaviconSettings::parse(fields)?),
            "placeholder" => Self::Placeholder(PlaceholderSettings::parse(fields)?),
            "palette" => Self::Palette(PaletteSettings::parse(fields)?),
            "contact-sheet" => Self::ContactSheet(ContactSheetSettings::parse(fields)?),
            "images-to-pdf" => Self::ImagesToPdf(ImagesToPdfSettings::parse(fields)?),
            other if is_custom_type(other) => Self::Custom(CustomSettings {
                node_type: other.to_owned(),
                settings: value.as_object().cloned().unwrap_or_default(),
            }),
            other => return Err(NodeSettingsError::UnknownType(other.to_owned())),
        })
    }

    /// The default settings of a node type, as a new node gets them.
    pub fn defaults(node_type: &str) -> Result<Self, NodeSettingsError> {
        Self::parse(node_type, &Value::Object(Map::new()))
    }

    /// The node type these settings belong to.
    pub fn node_type(&self) -> &str {
        match self {
            Self::Custom(custom) => &custom.node_type,
            other => other.info().node_type,
        }
    }

    /// The catalogue entry of the node type.
    pub fn info(&self) -> &'static NodeInfo {
        let node_type = match self {
            Self::Files(_) => "files",
            Self::Filter(_) => "filter",
            Self::Inspect(_) => "inspect",
            Self::Resize(_) => "resize",
            Self::Crop(_) => "crop",
            Self::Rotate(_) => "rotate",
            Self::StripMetadata(_) => "strip-metadata",
            Self::Convert(_) => "convert",
            Self::CompressToSize(_) => "compress-to-size",
            Self::OptimizePng(_) => "optimize-png",
            Self::Rename(_) => "rename",
            Self::Output(_) => "output",
            Self::Compare(_) => "compare",
            Self::Deduplicate(_) => "deduplicate",
            Self::AutoTrim(_) => "auto-trim",
            Self::Pad(_) => "pad",
            Self::PixelArt(_) => "pixel-art",
            Self::Split(_) => "split",
            Self::Adjust(_) => "adjust",
            Self::Filters(_) => "filters",
            Self::SharpenBlur(_) => "sharpen-blur",
            Self::Background(_) => "background",
            Self::TextWatermark(_) => "text-watermark",
            Self::ImageWatermark(_) => "image-watermark",
            Self::Border(_) => "border",
            Self::SetCopyright(_) => "set-copyright",
            Self::BestFormat(_) => "best-format",
            Self::ResponsiveSet(_) => "responsive-set",
            Self::Favicon(_) => "favicon",
            Self::Placeholder(_) => "placeholder",
            Self::Palette(_) => "palette",
            Self::ContactSheet(_) => "contact-sheet",
            Self::ImagesToPdf(_) => "images-to-pdf",
            Self::Custom(_) => return &CUSTOM_NODE,
        };
        CATALOGUE
            .iter()
            .find(|info| info.node_type == node_type)
            .unwrap_or(&CUSTOM_NODE)
    }

    /// The node's output ports.
    pub fn ports(&self) -> Vec<Port> {
        match self {
            Self::Filter(settings) => settings.ports(),
            Self::Deduplicate(_) => DeduplicateSettings::ports(),
            Self::ResponsiveSet(_) => vec![Port::new(OUTPUT_PORT_ID, "Images and HTML")],
            Self::Favicon(_) => vec![Port::new(OUTPUT_PORT_ID, "Icons and files")],
            _ => Port::output(),
        }
    }

    /// The item types that may enter the node. Files takes no input.
    pub fn accepts(&self) -> ItemTypeSet {
        match self {
            Self::Files(_) => ItemTypeSet::EMPTY,
            Self::Rename(_) | Self::Output(_) => ItemTypeSet::ALL_ITEMS,
            Self::OptimizePng(_) => ItemTypeSet::single(ItemFormat::Png),
            Self::CompressToSize(settings) => settings.accepts(),
            _ => ItemTypeSet::ALL_IMAGES,
        }
    }

    /// What leaves `port`, given what enters the node (already narrowed to what it accepts).
    pub fn produces(&self, input: ItemTypeSet, port: &str) -> ItemTypeSet {
        match self {
            Self::Files(_) => ItemTypeSet::ALL_IMAGES,
            Self::Filter(settings) => settings.produces(input, port),
            Self::Convert(settings) => settings.produces(input),
            Self::CompressToSize(settings) => settings.produces(input),
            Self::OptimizePng(_) => ItemTypeSet::single(ItemFormat::Png),
            Self::Output(_) => input.union(kept_types(input)),
            Self::BestFormat(settings) => settings.produces(input),
            Self::ResponsiveSet(settings) => settings.produces(input),
            Self::Favicon(_) => ItemTypeSet::of(&[
                ItemFormat::Ico,
                ItemFormat::Png,
                ItemFormat::Json,
                ItemFormat::Text,
            ]),
            Self::Placeholder(_) => ItemTypeSet::single(ItemFormat::Json),
            Self::Palette(settings) => settings.produces(),
            Self::ContactSheet(settings) => settings.produces(),
            Self::ImagesToPdf(_) => ItemTypeSet::single(ItemFormat::Pdf),
            _ => input,
        }
    }

    /// The settings as the pipeline file writes them.
    pub fn to_json(&self) -> Value {
        let value = match self {
            Self::Files(settings) | Self::Inspect(settings) | Self::Compare(settings) => {
                serde_json::to_value(settings)
            }
            Self::Filter(settings) => serde_json::to_value(settings),
            Self::Resize(settings) => serde_json::to_value(settings),
            Self::Crop(settings) => serde_json::to_value(settings),
            Self::Rotate(settings) => serde_json::to_value(settings),
            Self::StripMetadata(settings) => serde_json::to_value(settings),
            Self::Convert(settings) => serde_json::to_value(settings),
            Self::CompressToSize(settings) => serde_json::to_value(settings),
            Self::OptimizePng(settings) => serde_json::to_value(settings),
            Self::Rename(settings) => serde_json::to_value(settings),
            Self::Output(settings) => serde_json::to_value(settings),
            Self::Deduplicate(settings) => serde_json::to_value(settings),
            Self::AutoTrim(settings) => serde_json::to_value(settings),
            Self::Pad(settings) => serde_json::to_value(settings),
            Self::PixelArt(settings) => serde_json::to_value(settings),
            Self::Split(settings) => serde_json::to_value(settings),
            Self::Adjust(settings) => serde_json::to_value(settings),
            Self::Filters(settings) => serde_json::to_value(settings),
            Self::SharpenBlur(settings) => serde_json::to_value(settings),
            Self::Background(settings) => serde_json::to_value(settings),
            Self::TextWatermark(settings) => serde_json::to_value(settings),
            Self::ImageWatermark(settings) => serde_json::to_value(settings),
            Self::Border(settings) => serde_json::to_value(settings),
            Self::SetCopyright(settings) => serde_json::to_value(settings),
            Self::BestFormat(settings) => serde_json::to_value(settings),
            Self::ResponsiveSet(settings) => serde_json::to_value(settings),
            Self::Favicon(settings) => serde_json::to_value(settings),
            Self::Placeholder(settings) => serde_json::to_value(settings),
            Self::Palette(settings) => serde_json::to_value(settings),
            Self::ContactSheet(settings) => serde_json::to_value(settings),
            Self::ImagesToPdf(settings) => serde_json::to_value(settings),
            Self::Custom(settings) => return Value::Object(settings.settings.clone()),
        };
        // Settings are plain structs of numbers, text and lists, which always serialise.
        value.unwrap_or_else(|_| Value::Object(Map::new()))
    }

    /// The top-level setting keys of a node type, for checking pinned settings.
    pub fn keys(&self) -> Vec<String> {
        match self.to_json() {
            Value::Object(map) => map.keys().cloned().collect(),
            _ => Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_catalogued_type_has_defaults_that_round_trip() {
        for info in CATALOGUE {
            let defaults = NodeSettings::defaults(info.node_type).unwrap();
            assert_eq!(defaults.node_type(), info.node_type);
            assert_eq!(defaults.info(), info);
            let again = NodeSettings::parse(info.node_type, &defaults.to_json()).unwrap();
            assert_eq!(again, defaults, "{} settings round-trip", info.node_type);
        }
    }

    #[test]
    fn the_catalogue_lists_33_nodes_once_each() {
        assert_eq!(CATALOGUE.len(), 33);
        let mut types: Vec<&str> = CATALOGUE.iter().map(|info| info.node_type).collect();
        types.sort_unstable();
        types.dedup();
        assert_eq!(types.len(), 33);
    }

    #[test]
    fn node_flags_match_the_browser_definitions() {
        let files = node_info("files").unwrap();
        assert!(!files.has_input);
        let output = node_info("output").unwrap();
        assert!(output.delivers);
        assert!(!output.cacheable);
        for combining in ["deduplicate", "contact-sheet", "images-to-pdf"] {
            assert_eq!(node_info(combining).unwrap().mode, NodeMode::All);
        }
        assert_eq!(
            node_info("rename").unwrap().private_settings.to_vec(),
            ["template"]
        );
        assert!(node_info("remove-background").is_none());
    }

    #[test]
    fn unknown_types_are_refused() {
        assert_eq!(
            NodeSettings::defaults("sparkle"),
            Err(NodeSettingsError::UnknownType("sparkle".to_owned()))
        );
    }

    #[test]
    fn custom_types_need_a_full_lowercase_hash() {
        let hash = "a".repeat(64);
        let node_type = format!("custom:{hash}");
        let settings = NodeSettings::parse(&node_type, &json!({ "strength": 3 })).unwrap();
        assert_eq!(settings.node_type(), node_type);
        assert_eq!(settings.to_json(), json!({ "strength": 3 }));
        let NodeSettings::Custom(custom) = &settings else {
            panic!("custom settings");
        };
        assert_eq!(custom.sha256(), hash);
        assert!(NodeSettings::defaults(&format!("custom:{}", "A".repeat(64))).is_err());
        assert!(NodeSettings::defaults("custom:abc").is_err());
    }

    #[test]
    fn ports_accepts_and_produces_follow_the_definitions() {
        let optimize = NodeSettings::defaults("optimize-png").unwrap();
        assert_eq!(optimize.accepts(), ItemTypeSet::single(ItemFormat::Png));
        let output = NodeSettings::defaults("output").unwrap();
        assert_eq!(output.accepts(), ItemTypeSet::ALL_ITEMS);
        let heic = ItemTypeSet::single(ItemFormat::Heic);
        assert_eq!(output.produces(heic, "out"), heic.union(kept_types(heic)));
        let dedupe = NodeSettings::defaults("deduplicate").unwrap();
        let ids: Vec<String> = dedupe.ports().into_iter().map(|port| port.id).collect();
        assert_eq!(ids, ["out", "duplicates"]);
        let palette = NodeSettings::parse("palette", &json!({ "format": "css" })).unwrap();
        assert_eq!(
            palette.produces(ItemTypeSet::ALL_IMAGES, "out"),
            ItemTypeSet::single(ItemFormat::Text)
        );
        let resize = NodeSettings::defaults("resize").unwrap();
        let png = ItemTypeSet::single(ItemFormat::Png);
        assert_eq!(resize.produces(png, "out"), png);
    }

    #[test]
    fn keys_list_the_top_level_settings() {
        let mut keys = NodeSettings::defaults("strip-metadata").unwrap().keys();
        keys.sort();
        assert_eq!(keys, ["keepColourProfile", "mode"]);
    }
}
