//! Favicon / App icons: every favicon and app icon size from one image, with an ICO file, a web
//! app manifest and the HTML that links them, in a folder named after the image.

use std::collections::BTreeMap;

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::FaviconSettings;
use hexlode_format::catalogue::output::{EncoderSettings, PngSettings, SquareFit};
use hexlode_format::catalogue::size::ResizeMethod;
use serde::Serialize;

use super::resize::scale;
use crate::codec;
use crate::compose::{CLEAR, Rgba, canvas, draw_over, rgba_of};
use crate::error::{NodeError, codes};
use crate::file_item::{
    encoded_image, escape_attribute, file_item, folder_of, json_item, stem_of, text_item,
    url_of_path,
};
use crate::ico::{IcoImage, pack_ico};
use crate::image::{image_of, pixels_of};
use crate::item::ImageMetadata;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;

const LABEL: &str = "Favicon / App icons";

const ICO_SIZES: [u32; 3] = [16, 32, 48];
/// Maskable icons keep their content inside the middle 80% circle, so pad by over a fifth.
const MASKABLE_PADDING: f64 = 22.0;

/// One PNG icon.
struct IconSpec {
    file: &'static str,
    size: u32,
    /// Apple and maskable icons must not be transparent.
    opaque: bool,
    padding: Option<f64>,
}

const fn icon(file: &'static str, size: u32, opaque: bool, padding: Option<f64>) -> IconSpec {
    IconSpec {
        file,
        size,
        opaque,
        padding,
    }
}

/// The PNG icons, largest first so the first one previews best.
const PNG_ICONS: [IconSpec; 6] = [
    icon("icon-512.png", 512, false, None),
    icon("icon-maskable-512.png", 512, true, Some(MASKABLE_PADDING)),
    icon("icon-192.png", 192, false, None),
    icon("apple-touch-icon.png", 180, true, None),
    icon("favicon-32x32.png", 32, false, None),
    icon("favicon-16x16.png", 16, false, None),
];

/// Oxipng's fast level: on icons it is well over twice as quick for files under 1% larger.
fn icon_encoder() -> EncoderSettings {
    EncoderSettings::Png(PngSettings {
        optimisation_level: 1,
        interlace: false,
    })
}

/// A square icon: the image fitted inside the padding, on transparency or a colour (`drawIcon`).
fn draw_icon(
    source: &Pixels,
    size: u32,
    padding: f64,
    fill: Rgba,
    fit: SquareFit,
) -> Result<Pixels, NodeError> {
    let side = (f64::from(size) * (1.0 - 2.0 * padding / 100.0))
        .round()
        .max(1.0);
    let cropped;
    let image = if fit == SquareFit::Cover {
        let square = source.width.min(source.height);
        let x = (source.width - square) / 2;
        let y = (source.height - square) / 2;
        cropped = source.crop(x, y, square, square);
        &cropped
    } else {
        source
    };
    let factor = (side / f64::from(image.width)).min(side / f64::from(image.height));
    let width = (f64::from(image.width) * factor).round().max(1.0) as u32;
    let height = (f64::from(image.height) * factor).round().max(1.0) as u32;
    let scaled;
    let top = if width == image.width && height == image.height {
        image
    } else {
        scaled = scale(image, width, height, ResizeMethod::Lanczos3)?;
        &scaled
    };
    let mut base = canvas(size, size, fill)
        .ok_or_else(|| NodeError::new(codes::MEMORY_BUDGET, "The icon does not fit in memory."))?;
    let x = (i64::from(size) - i64::from(width)).div_euclid(2);
    let y = (i64::from(size) - i64::from(height)).div_euclid(2);
    draw_over(&mut base, top, x, y, 1.0);
    Ok(base)
}

#[derive(Serialize)]
struct ManifestIcon {
    src: String,
    sizes: &'static str,
    #[serde(rename = "type")]
    kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    purpose: Option<&'static str>,
}

#[derive(Serialize)]
struct Manifest<'a> {
    name: &'a str,
    short_name: &'a str,
    icons: [ManifestIcon; 3],
    theme_color: &'a str,
    background_color: &'a str,
    display: &'static str,
}

/// The node.
pub struct Favicon {
    settings: FaviconSettings,
}

impl Favicon {
    /// Favicon / App icons with its settings.
    pub fn new(settings: FaviconSettings) -> Self {
        Self { settings }
    }

    fn manifest<'a>(&'a self, image_name: &'a str) -> Manifest<'a> {
        let trimmed = self.settings.name.trim();
        let name = if trimmed.is_empty() {
            stem_of(image_name)
        } else {
            trimmed
        };
        let src = |file: &str| format!("{}{file}", url_of_path(&self.settings.path));
        let entry = |file: &str, sizes: &'static str, purpose: Option<&'static str>| ManifestIcon {
            src: src(file),
            sizes,
            kind: "image/png",
            purpose,
        };
        Manifest {
            name,
            short_name: name,
            icons: [
                entry("icon-192.png", "192x192", None),
                entry("icon-512.png", "512x512", None),
                entry("icon-maskable-512.png", "512x512", Some("maskable")),
            ],
            theme_color: &self.settings.theme_colour,
            background_color: &self.settings.background,
            display: "standalone",
        }
    }

    fn html(&self) -> String {
        let href = |file: &str| {
            let path = url_of_path(&self.settings.path);
            escape_attribute(&format!("{path}{file}"))
        };
        [
            format!(
                "<link rel=\"icon\" href=\"{}\" sizes=\"16x16 32x32 48x48\">",
                href("favicon.ico")
            ),
            format!(
                "<link rel=\"icon\" type=\"image/png\" sizes=\"32x32\" href=\"{}\">",
                href("favicon-32x32.png")
            ),
            format!(
                "<link rel=\"icon\" type=\"image/png\" sizes=\"16x16\" href=\"{}\">",
                href("favicon-16x16.png")
            ),
            format!(
                "<link rel=\"apple-touch-icon\" href=\"{}\">",
                href("apple-touch-icon.png")
            ),
            format!(
                "<link rel=\"manifest\" href=\"{}\">",
                href("site.webmanifest")
            ),
            format!(
                "<meta name=\"theme-color\" content=\"{}\">",
                escape_attribute(&self.settings.theme_colour)
            ),
            String::new(),
        ]
        .join("\n")
    }
}

impl Node for Favicon {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let image = image_of(&item, LABEL)?;
        let pixels = pixels_of(image, context)?
            .as_ref()
            .clone()
            .apply_orientation(item.meta.orientation());
        let name = &item.meta.name;
        let source = &item.meta.source;
        let folder = format!("{}{}/", folder_of(name), stem_of(name));
        let background = rgba_of(&self.settings.background);
        let encoder = icon_encoder();
        // Plain icons of the same size are identical, so the ICO reuses the PNG favicons.
        let mut plain: BTreeMap<u32, (Vec<u8>, Pixels)> = BTreeMap::new();
        let mut draw =
            |size: u32, spec: Option<&IconSpec>| -> Result<(Vec<u8>, Pixels), NodeError> {
                let is_plain = spec.is_none_or(|spec| !spec.opaque && spec.padding.is_none());
                if is_plain && let Some(cached) = plain.get(&size) {
                    return Ok(cached.clone());
                }
                let padding = spec
                    .and_then(|spec| spec.padding)
                    .unwrap_or(self.settings.padding);
                let fill = if spec.is_some_and(|spec| spec.opaque) {
                    background
                } else {
                    CLEAR
                };
                let drawn = draw_icon(&pixels, size, padding, fill, self.settings.fit)?;
                let bytes = codec::encode(&drawn, &encoder, &ImageMetadata::default())?.bytes;
                if is_plain {
                    plain.insert(size, (bytes.clone(), drawn.clone()));
                }
                Ok((bytes, drawn))
            };
        let mut icons = Vec::with_capacity(PNG_ICONS.len());
        for spec in &PNG_ICONS {
            let (bytes, drawn) = draw(spec.size, Some(spec))?;
            icons.push(encoded_image(
                format!("{folder}{}", spec.file),
                bytes,
                drawn,
                encoder.clone(),
                source.clone(),
            ));
        }
        let mut ico_pngs = Vec::with_capacity(ICO_SIZES.len());
        for size in ICO_SIZES {
            ico_pngs.push((size, draw(size, None)?.0));
        }
        let ico_images: Vec<IcoImage<'_>> = ico_pngs
            .iter()
            .map(|(size, png)| IcoImage {
                width: *size,
                height: *size,
                png,
            })
            .collect();
        let ico = pack_ico(&ico_images)?;
        let mut outputs = Vec::with_capacity(PNG_ICONS.len() + 3);
        outputs.push(file_item(
            ItemFormat::Ico,
            format!("{folder}favicon.ico"),
            ico,
            source.clone(),
        ));
        outputs.extend(icons);
        outputs.push(json_item(
            format!("{folder}site.webmanifest"),
            &self.manifest(name),
            source.clone(),
        )?);
        outputs.push(text_item(
            format!("{folder}favicon.html"),
            &self.html(),
            source.clone(),
        ));
        Ok(outputs.into_iter().map(NodeResult::out).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ico::tests::read_ico;
    use crate::item::{Item, Payload};
    use crate::limits::ItemLimits;
    use crate::node::testing::Harness;
    use crate::source::tests::pixel_item;

    fn settings() -> FaviconSettings {
        FaviconSettings {
            path: "/static/\"x\"/".to_owned(),
            ..FaviconSettings::default()
        }
    }

    fn bytes(item: &Item) -> Vec<u8> {
        match &item.payload {
            Payload::File(file) => file.bytes.to_vec(),
            Payload::Image(image) => image.encoded.as_ref().unwrap().to_vec(),
        }
    }

    fn run(settings: FaviconSettings, item: Item) -> Vec<Item> {
        Harness::new()
            .run(&Favicon::new(settings), item, None)
            .unwrap()
            .into_iter()
            .map(|result| match result {
                NodeResult::Output { item, .. } => item,
                NodeResult::Passed { .. } | NodeResult::Failed { .. } => panic!("expected an item"),
            })
            .collect()
    }

    #[test]
    fn every_file_lands_in_a_folder_named_after_the_image() {
        let outputs = run(settings(), pixel_item("trip/logo.png", 48, 32, 1));
        let names: Vec<&str> = outputs.iter().map(|item| item.meta.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "trip/logo/favicon.ico",
                "trip/logo/icon-512.png",
                "trip/logo/icon-maskable-512.png",
                "trip/logo/icon-192.png",
                "trip/logo/apple-touch-icon.png",
                "trip/logo/favicon-32x32.png",
                "trip/logo/favicon-16x16.png",
                "trip/logo/site.webmanifest",
                "trip/logo/favicon.html",
            ]
        );
        let formats: Vec<ItemFormat> = outputs.iter().map(|item| item.meta.format).collect();
        assert_eq!(formats[0], ItemFormat::Ico);
        assert!(
            formats[1..7]
                .iter()
                .all(|format| *format == ItemFormat::Png)
        );
        assert_eq!(formats[7], ItemFormat::Json);
        assert_eq!(formats[8], ItemFormat::Text);
    }

    #[test]
    fn icons_fit_inside_and_opaque_ones_fill_the_background() {
        let outputs = run(settings(), pixel_item("logo.png", 48, 32, 1));
        let limits = ItemLimits::default();
        let plain = codec::decode(&bytes(&outputs[1]), &limits).unwrap();
        assert_eq!((plain.width, plain.height), (512, 512));
        assert_eq!(plain.pixel(100, 256), Some([255, 0, 0, 255]));
        assert_eq!(plain.pixel(400, 256), Some([0, 0, 255, 255]));
        assert_eq!(plain.pixel(256, 10).map(|pixel| pixel[3]), Some(0));
        let maskable = codec::decode(&bytes(&outputs[2]), &limits).unwrap();
        assert_eq!(maskable.pixel(256, 10), Some([255, 255, 255, 255]));
        // 22% padding leaves a 287 pixel box: the image starts 112 pixels in.
        assert_eq!(maskable.pixel(100, 256), Some([255, 255, 255, 255]));
        assert_eq!(maskable.pixel(130, 256), Some([255, 0, 0, 255]));
        let apple = codec::decode(&bytes(&outputs[4]), &limits).unwrap();
        assert_eq!((apple.width, apple.height), (180, 180));
        assert!(!apple.has_transparency());
    }

    #[test]
    fn cover_fills_the_square_from_the_middle() {
        let settings = FaviconSettings {
            fit: SquareFit::Cover,
            ..settings()
        };
        let outputs = run(settings, pixel_item("logo.png", 48, 32, 1));
        let plain = codec::decode(&bytes(&outputs[1]), &ItemLimits::default()).unwrap();
        assert!(!plain.has_transparency());
    }

    #[test]
    fn the_ico_holds_the_small_plain_icons() {
        let outputs = run(settings(), pixel_item("logo.png", 48, 32, 1));
        let entries = read_ico(&bytes(&outputs[0]));
        let sizes: Vec<(u8, u8, u16)> = entries
            .iter()
            .map(|entry| (entry.width, entry.height, entry.bits))
            .collect();
        assert_eq!(sizes, [(16, 16, 32), (32, 32, 32), (48, 48, 32)]);
        // The 16 and 32 pixel entries are the PNG favicons themselves.
        assert_eq!(entries[0].png, bytes(&outputs[6]));
        assert_eq!(entries[1].png, bytes(&outputs[5]));
        let icon = codec::decode(&entries[2].png, &ItemLimits::default()).unwrap();
        assert_eq!((icon.width, icon.height), (48, 48));
    }

    #[test]
    fn the_manifest_and_html_link_every_file() {
        let outputs = run(settings(), pixel_item("trip/logo.png", 48, 32, 1));
        let manifest: serde_json::Value = serde_json::from_slice(&bytes(&outputs[7])).unwrap();
        assert_eq!(manifest["name"], "logo");
        assert_eq!(manifest["short_name"], "logo");
        assert_eq!(
            manifest["icons"][2]["src"],
            "/static/%22x%22/icon-maskable-512.png"
        );
        assert_eq!(manifest["icons"][2]["purpose"], "maskable");
        assert!(manifest["icons"][0].get("purpose").is_none());
        assert_eq!(manifest["display"], "standalone");
        let keys: Vec<&String> = manifest.as_object().unwrap().keys().collect();
        assert_eq!(keys.len(), 6);
        let html = String::from_utf8(bytes(&outputs[8])).unwrap();
        assert!(html.starts_with(
            "<link rel=\"icon\" href=\"/static/%22x%22/favicon.ico\" sizes=\"16x16 32x32 48x48\">\n"
        ));
        assert!(html.ends_with("<meta name=\"theme-color\" content=\"#ffffff\">\n"));
        assert_eq!(html.lines().count(), 6);
    }
}
