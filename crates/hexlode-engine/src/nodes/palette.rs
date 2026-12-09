//! Palette: the main colours of each image, as JSON data or CSS variables in a text file.

use hexlode_format::catalogue::PaletteSettings;
use hexlode_format::catalogue::output::PaletteFormat;
use hexlode_format::{ItemFormat, ItemKind};
use serde::Serialize;
use serde_json::Value;

use crate::error::{NodeError, codes};
use crate::image::{image_of, pixels_of};
use crate::imaging::colour::js_number;
use crate::imaging::palette::{PaletteColour, extract_palette};
use crate::item::{Item, ItemMeta};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// `trip/photo.jpg` with ending `.palette.json` becomes `trip/photo.palette.json`
/// (`nameWithEnding`).
pub fn name_with_ending(name: &str, ending: &str) -> String {
    let after_slash = name.rfind('/').map_or(0, |slash| slash + 1);
    let stem = match name.rfind('.') {
        Some(dot) if dot > after_slash => &name[..dot],
        _ => name,
    };
    format!("{stem}{ending}")
}

/// The name without folders or extension (`stemOf`).
fn stem_of(name: &str) -> &str {
    let leaf = name.rfind('/').map_or(name, |slash| &name[slash + 1..]);
    match leaf.rfind('.') {
        Some(dot) if dot > 0 => &leaf[..dot],
        _ => leaf,
    }
}

/// A CSS name from a file name: lowercase letters, digits and dashes (`cssName`).
///
/// The browser turns each run of other characters into a dash and then drops a dash at either
/// end, which is the same as joining the runs of allowed characters with dashes.
fn css_name(name: &str) -> String {
    let lower = stem_of(name).to_lowercase();
    let words: Vec<&str> = lower
        .split(|character: char| !(character.is_ascii_lowercase() || character.is_ascii_digit()))
        .filter(|word| !word.is_empty())
        .collect();
    if words.is_empty() {
        "image".to_owned()
    } else {
        words.join("-")
    }
}

fn css(name: &str, colours: &[PaletteColour]) -> String {
    let prefix = css_name(name);
    let lines: Vec<String> = colours
        .iter()
        .enumerate()
        .map(|(index, colour)| format!("  --{prefix}-{}: {};", index + 1, colour.hex))
        .collect();
    format!(":root {{\n{}\n}}\n", lines.join("\n"))
}

#[derive(Serialize)]
struct PaletteFile<'a> {
    image: &'a str,
    colours: Vec<ColourEntry<'a>>,
}

#[derive(Serialize)]
struct ColourEntry<'a> {
    hex: &'a str,
    share: Value,
}

/// The palette as `JSON.stringify(value, null, 2)` writes it, with a final newline.
fn json(name: &str, colours: &[PaletteColour]) -> Result<String, NodeError> {
    let file = PaletteFile {
        image: name,
        colours: colours
            .iter()
            .map(|colour| ColourEntry {
                hex: &colour.hex,
                share: js_number(colour.share),
            })
            .collect(),
    };
    let text = serde_json::to_string_pretty(&file).map_err(|error| {
        NodeError::new(
            codes::CODEC_FAILED,
            format!("The palette could not be written: {error}"),
        )
    })?;
    Ok(format!("{text}\n"))
}

/// A data item made from an image, keeping the source it came from (`textItem`).
fn data_item(item: &Item, format: ItemFormat, name: String, text: String) -> Item {
    let bytes = text.into_bytes();
    let meta = ItemMeta {
        kind: ItemKind::Data,
        format,
        name,
        size: Some(bytes.len() as u64),
        width: None,
        height: None,
        orientation: None,
        source: item.meta.source.clone(),
    };
    Item::file(meta, bytes)
}

/// The Palette node.
pub struct Palette {
    settings: PaletteSettings,
}

impl Palette {
    /// Palette with its settings.
    pub fn new(settings: PaletteSettings) -> Self {
        Self { settings }
    }
}

impl Node for Palette {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Palette"));
        };
        let image = image_of(&item, "Palette")?;
        let pixels = pixels_of(image, context)?;
        let colours = extract_palette(&pixels, self.settings.count as usize);
        let name = &item.meta.name;
        let output = match self.settings.format {
            PaletteFormat::Css => data_item(
                &item,
                ItemFormat::Text,
                name_with_ending(name, ".palette.css"),
                css(name, &colours),
            ),
            PaletteFormat::Json => data_item(
                &item,
                ItemFormat::Json,
                name_with_ending(name, ".palette.json"),
                json(name, &colours)?,
            ),
        };
        Ok(vec![NodeResult::out(output)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::item::Payload;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    fn text_of(item: &Item) -> String {
        let Payload::File(file) = &item.payload else {
            panic!("expected a file");
        };
        String::from_utf8(file.bytes.to_vec()).unwrap()
    }

    fn run(format: PaletteFormat, name: &str) -> Item {
        let node = Palette::new(PaletteSettings { count: 6, format });
        only_output(
            Harness::new()
                .run(&node, pixel_item(name, 4, 2, 1), None)
                .unwrap(),
        )
        .1
    }

    #[test]
    fn json_lists_colours_most_common_first() {
        let item = run(PaletteFormat::Json, "trip/photo.png");
        assert_eq!(
            (item.meta.kind, item.meta.format),
            (ItemKind::Data, ItemFormat::Json)
        );
        assert_eq!(item.meta.name, "trip/photo.palette.json");
        let text = text_of(&item);
        assert_eq!(
            text,
            "{\n  \"image\": \"trip/photo.png\",\n  \"colours\": [\n    {\n      \"hex\": \"#0000ff\",\n      \"share\": 0.5\n    },\n    {\n      \"hex\": \"#ff0000\",\n      \"share\": 0.5\n    }\n  ]\n}\n"
        );
        assert_eq!(item.meta.size, Some(text.len() as u64));
        assert_eq!(item.meta.source.size, 1);
    }

    #[test]
    fn css_names_variables_after_the_file() {
        let item = run(PaletteFormat::Css, "Trip Photos/My Photo (2).PNG");
        assert_eq!(
            (item.meta.kind, item.meta.format),
            (ItemKind::Data, ItemFormat::Text)
        );
        assert_eq!(item.meta.name, "Trip Photos/My Photo (2).palette.css");
        assert_eq!(
            text_of(&item),
            ":root {\n  --my-photo-2-1: #0000ff;\n  --my-photo-2-2: #ff0000;\n}\n"
        );
    }

    #[test]
    fn names_follow_the_browser() {
        assert_eq!(
            name_with_ending("photo", ".palette.json"),
            "photo.palette.json"
        );
        assert_eq!(name_with_ending(".hidden", ".x"), ".hidden.x");
        assert_eq!(stem_of("a/b.c/d.e.png"), "d.e");
        assert_eq!(css_name("--Ünïcode--.png"), "n-code");
        assert_eq!(css_name("___.png"), "image");
        assert_eq!(css_name("photo"), "photo");
    }
}
