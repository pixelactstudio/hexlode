//! Responsive set: the image at several widths, and a ready `<img srcset>` HTML snippet.

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::ResponsiveSetSettings;
use hexlode_format::catalogue::output::{EncoderSettings, ResponsiveFormat};
use hexlode_format::catalogue::size::ResizeMethod;

use super::resize::scale;
use crate::error::{NodeError, codes};
use crate::file_item::{
    escape_attribute, leaf_of, name_with_ending, name_with_suffix, text_item, url_of_name,
    url_of_path,
};
use crate::image::{
    encode_image, image_of, kept_format, pixels_of, warn_kept_format, with_upright_pixels,
};
use crate::item::Item;
use crate::names::NameResolver;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;

const LABEL: &str = "Responsive set";

/// Requested widths up to the image's own; when any were larger, the image's own width too
/// (`planWidths`). Sorted, smallest first.
pub(crate) fn plan_widths(widths: &[u32], width: u32) -> Vec<u32> {
    let mut fitting: Vec<u32> = Vec::new();
    for value in widths {
        if *value < width && !fitting.contains(value) {
            fitting.push(*value);
        }
    }
    let larger = widths.iter().any(|value| *value >= width);
    if larger || fitting.is_empty() {
        fitting.push(width);
    }
    fitting.sort_unstable();
    fitting
}

/// The `<img>` snippet for the files, smallest first (`snippet`).
fn snippet(files: &[Item], settings: &ResponsiveSetSettings) -> String {
    let url = |name: &str| {
        let path = url_of_path(&settings.path);
        // The name in the delivery: a fresh resolver only replaces what file systems refuse.
        let delivered = NameResolver::new().resolve(name);
        escape_attribute(&format!("{path}{}", url_of_name(leaf_of(&delivered))))
    };
    let size = |item: &Item| (item.meta.width.unwrap_or(0), item.meta.height.unwrap_or(0));
    let Some(largest) = files.last() else {
        return String::new();
    };
    let (width, height) = size(largest);
    let srcset: Vec<String> = files
        .iter()
        .map(|file| format!("{} {}w", url(&file.meta.name), size(file).0))
        .collect();
    [
        "<img".to_owned(),
        format!("  src=\"{}\"", url(&largest.meta.name)),
        format!("  srcset=\"{}\"", srcset.join(", ")),
        format!("  sizes=\"{}\"", escape_attribute(&settings.sizes)),
        format!("  width=\"{width}\""),
        format!("  height=\"{height}\""),
        "  alt=\"\"".to_owned(),
        "  loading=\"lazy\"".to_owned(),
        "  decoding=\"async\"".to_owned(),
        ">".to_owned(),
        String::new(),
    ]
    .join("\n")
}

/// The Responsive set node.
pub struct ResponsiveSet {
    settings: ResponsiveSetSettings,
}

impl ResponsiveSet {
    /// Responsive set with its settings.
    pub fn new(settings: ResponsiveSetSettings) -> Self {
        Self { settings }
    }
}

impl Node for ResponsiveSet {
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
        let own = item.meta.format;
        let format = if self.settings.format == ResponsiveFormat::Original {
            let kept = kept_format(own, &pixels);
            if kept != own {
                warn_kept_format(context, kept);
            }
            kept
        } else {
            ItemFormat::parse(self.settings.format.as_str()).unwrap_or(own)
        };
        let encoder =
            EncoderSettings::with_quality(format, self.settings.quality).ok_or_else(|| {
                NodeError::new(
                    codes::UNSUPPORTED_FORMAT,
                    format!("Hexlode cannot write {}.", format.label()),
                )
            })?;
        // Largest first: each width is resized from the smallest one already made that is at
        // least twice as wide, which keeps the detail of resizing from full size at a fraction of
        // the work.
        let mut made: Vec<Pixels> = Vec::new();
        let mut outputs: Vec<Item> = Vec::new();
        for width in plan_widths(&self.settings.widths, pixels.width)
            .into_iter()
            .rev()
        {
            let height = ((f64::from(pixels.height) * f64::from(width) / f64::from(pixels.width))
                .round()
                .max(1.0)) as u32;
            let resized = if width == pixels.width {
                pixels.clone()
            } else {
                let from = made
                    .iter()
                    .rev()
                    .find(|larger| u64::from(larger.width) >= u64::from(width) * 2)
                    .unwrap_or(&pixels);
                let resized = scale(from, width, height, ResizeMethod::Lanczos3)?;
                made.push(resized.clone());
                resized
            };
            let mut sized = with_upright_pixels(&item, image, resized);
            sized.meta.name = name_with_suffix(&item.meta.name, &format!("-{width}w"));
            let sized_image = image_of(&sized, LABEL)?;
            outputs.push(encode_image(&sized, sized_image, &encoder, context)?);
        }
        outputs.reverse();
        let html = text_item(
            name_with_ending(&item.meta.name, ".html"),
            &snippet(&outputs, &self.settings),
            item.meta.source.clone(),
        );
        let mut results: Vec<NodeResult> = outputs.into_iter().map(NodeResult::out).collect();
        results.push(NodeResult::out(html));
        Ok(results)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::item::Payload;
    use crate::limits::ItemLimits;
    use crate::node::testing::Harness;
    use crate::source::tests::pixel_item;

    fn settings(widths: Vec<u32>, format: ResponsiveFormat) -> ResponsiveSetSettings {
        ResponsiveSetSettings {
            widths,
            format,
            quality: 80,
            sizes: "(min-width: 40em) 50vw, 100vw".to_owned(),
            path: "/img/".to_owned(),
        }
    }

    fn run(settings: ResponsiveSetSettings, item: Item) -> Vec<Item> {
        Harness::new()
            .run(&ResponsiveSet::new(settings), item, None)
            .unwrap()
            .into_iter()
            .map(|result| match result {
                NodeResult::Output { item, .. } => item,
                NodeResult::Passed { .. } | NodeResult::Failed { .. } => panic!("expected an item"),
            })
            .collect()
    }

    fn bytes(item: &Item) -> Vec<u8> {
        match &item.payload {
            Payload::File(file) => file.bytes.to_vec(),
            Payload::Image(image) => image.encoded.as_ref().unwrap().to_vec(),
        }
    }

    #[test]
    fn widths_stop_at_the_image_and_include_it_when_asked_for_more() {
        assert_eq!(plan_widths(&[480, 960, 1440, 1920], 1000), [480, 960, 1000]);
        assert_eq!(plan_widths(&[480, 480, 200], 1000), [200, 480]);
        assert_eq!(plan_widths(&[2000], 1000), [1000]);
        assert_eq!(plan_widths(&[1000], 1000), [1000]);
    }

    #[test]
    fn each_width_is_a_file_and_the_snippet_lists_them() {
        let outputs = run(
            settings(vec![16, 32, 100], ResponsiveFormat::Png),
            pixel_item("trip/photo.png", 48, 32, 1),
        );
        let names: Vec<&str> = outputs.iter().map(|item| item.meta.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "trip/photo-16w.png",
                "trip/photo-32w.png",
                "trip/photo-48w.png",
                "trip/photo.html"
            ]
        );
        let limits = ItemLimits::default();
        let sizes: Vec<(u32, u32)> = outputs[..3]
            .iter()
            .map(|item| {
                let pixels = crate::codec::decode(&bytes(item), &limits).unwrap();
                (pixels.width, pixels.height)
            })
            .collect();
        assert_eq!(sizes, [(16, 11), (32, 21), (48, 32)]);
        let html = String::from_utf8(bytes(&outputs[3])).unwrap();
        assert_eq!(outputs[3].meta.format, ItemFormat::Text);
        assert_eq!(
            html,
            "<img\n  src=\"/img/photo-48w.png\"\n  srcset=\"/img/photo-16w.png 16w, /img/photo-32w.png 32w, /img/photo-48w.png 48w\"\n  sizes=\"(min-width: 40em) 50vw, 100vw\"\n  width=\"48\"\n  height=\"32\"\n  alt=\"\"\n  loading=\"lazy\"\n  decoding=\"async\"\n>\n"
        );
    }

    #[test]
    fn turned_images_are_sized_upright() {
        let outputs = run(
            settings(vec![16, 64], ResponsiveFormat::Webp),
            pixel_item("photo.png", 48, 32, 6),
        );
        assert_eq!(outputs[0].meta.name, "photo-16w.webp");
        assert_eq!(
            (outputs[0].meta.width, outputs[0].meta.height),
            (Some(16), Some(24))
        );
        assert_eq!(outputs[0].meta.orientation, Some(1));
        assert_eq!(outputs[1].meta.name, "photo-32w.webp");
        assert_eq!(outputs[1].meta.height, Some(48));
    }
}
