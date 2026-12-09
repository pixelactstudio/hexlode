//! Rename: names files from a template such as `{name}-{width}w`. Output numbers duplicate names.

use hexlode_format::ItemKind;
use hexlode_format::catalogue::RenameSettings;

use crate::error::NodeError;
use crate::item::ItemMeta;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// The Rename node.
pub struct Rename {
    settings: RenameSettings,
}

impl Rename {
    /// Rename with its settings.
    pub fn new(settings: RenameSettings) -> Self {
        Self { settings }
    }
}

/// Renders the new name. An image's extension follows its format; other items keep theirs
/// (`renderName`).
pub fn render_name(meta: &ItemMeta, settings: &RenameSettings) -> String {
    let (folder, leaf) = match meta.name.rfind('/') {
        Some(slash) => meta.name.split_at(slash + 1),
        None => ("", meta.name.as_str()),
    };
    let (stem, kept) = match leaf.rfind('.') {
        Some(dot) if dot > 0 => (&leaf[..dot], &leaf[dot + 1..]),
        _ => (leaf, meta.format.as_str()),
    };
    let (width, height) = meta.display_size();
    let replaced: String = settings
        .template
        .replace("{name}", stem)
        .replace("{width}", &width.to_string())
        .replace("{height}", &height.to_string())
        .replace("{format}", meta.format.as_str())
        .chars()
        .map(|character| match character {
            '/' | '\\' | '?' | '%' | '*' | ':' | '|' | '"' | '<' | '>' => '-',
            other => other,
        })
        .collect();
    let mut rendered = replaced.trim().to_owned();
    if settings.replace_spaces {
        rendered = rendered.split_whitespace().collect::<Vec<_>>().join("-");
    }
    if settings.lowercase {
        rendered = rendered.to_lowercase();
    }
    let extension = if meta.kind == ItemKind::Image {
        meta.format.extension()
    } else {
        kept
    };
    let name = if rendered.is_empty() { stem } else { &rendered };
    format!("{folder}{name}.{extension}")
}

impl Node for Rename {
    fn run(
        &self,
        input: NodeInput<'_>,
        _context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(mut item) = input else {
            return Err(NodeError::wrong_item("Rename"));
        };
        item.meta.name = render_name(&item.meta, &self.settings);
        Ok(vec![NodeResult::out(item)])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::item::SourceMeta;
    use hexlode_format::ItemFormat;

    fn meta(name: &str, kind: ItemKind, format: ItemFormat, orientation: u16) -> ItemMeta {
        ItemMeta {
            kind,
            format,
            name: name.to_owned(),
            size: None,
            width: (kind == ItemKind::Image).then_some(48),
            height: (kind == ItemKind::Image).then_some(32),
            orientation: (kind == ItemKind::Image).then_some(orientation),
            source: SourceMeta {
                size: 1,
                format,
                width: None,
                height: None,
            },
        }
    }

    fn settings(template: &str, lowercase: bool, replace_spaces: bool) -> RenameSettings {
        RenameSettings {
            template: template.to_owned(),
            lowercase,
            replace_spaces,
        }
    }

    #[test]
    fn templates_fill_tokens_with_the_displayed_size() {
        let photo = meta("trip/Beach Day.jpg", ItemKind::Image, ItemFormat::Webp, 6);
        assert_eq!(
            render_name(
                &photo,
                &settings("{name}-{width}x{height}-{format}", false, false)
            ),
            "trip/Beach Day-32x48-webp.webp"
        );
        assert_eq!(
            render_name(&photo, &settings("{name}", true, true)),
            "trip/beach-day.webp"
        );
    }

    #[test]
    fn unsafe_characters_and_empty_results() {
        let photo = meta("a.png", ItemKind::Image, ItemFormat::Png, 1);
        assert_eq!(
            render_name(&photo, &settings("x/y:z", false, false)),
            "x-y-z.png"
        );
        assert_eq!(render_name(&photo, &settings("   ", false, false)), "a.png");
        assert_eq!(render_name(&photo, &settings("", false, true)), "a.png");
    }

    #[test]
    fn other_items_keep_their_extension() {
        let data = meta("palette.json", ItemKind::Data, ItemFormat::Json, 1);
        assert_eq!(
            render_name(&data, &settings("{name}-{width}", false, false)),
            "palette-0.json"
        );
        let bare = meta("notes", ItemKind::Data, ItemFormat::Text, 1);
        assert_eq!(
            render_name(&bare, &settings("{name}", false, false)),
            "notes.text"
        );
        let hidden = meta(".env", ItemKind::Data, ItemFormat::Text, 1);
        assert_eq!(
            render_name(&hidden, &settings("{name}", false, false)),
            ".env.text"
        );
    }
}
