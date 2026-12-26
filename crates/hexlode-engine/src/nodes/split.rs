//! Split / Tile: cuts one image into a grid of images. Tiles are cut from the upright image and
//! numbered left to right, top to bottom.

use hexlode_format::catalogue::SplitSettings;

use crate::error::NodeError;
use crate::image::{image_of, pixels_of, with_upright_pixels};
use crate::imaging::colour::js_round;
use crate::item::ItemMeta;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};

/// One tile: its name and where it sits on the upright image.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tile {
    /// The item's name with a numbered suffix, such as `photo-2.jpg`.
    pub name: String,
    /// Left edge.
    pub x: u32,
    /// Top edge.
    pub y: u32,
    /// Width.
    pub width: u32,
    /// Height.
    pub height: u32,
}

/// `trip/photo.jpg` with suffix `-2` becomes `trip/photo-2.jpg` (`nameWithSuffix`).
pub fn name_with_suffix(name: &str, suffix: &str) -> String {
    let after_slash = name.rfind('/').map_or(0, |slash| slash + 1);
    match name.rfind('.') {
        Some(dot) if dot > after_slash => format!("{}{suffix}{}", &name[..dot], &name[dot..]),
        _ => format!("{name}{suffix}"),
    }
}

/// Tile edges along one side, spreading leftover pixels evenly (`edges`).
fn edges(length: u32, parts: u32) -> Vec<u32> {
    (0..=parts)
        .map(|index| js_round(f64::from(index) * f64::from(length) / f64::from(parts)) as u32)
        .collect()
}

/// The tiles of an upright image, left to right and top to bottom, with their numbered names
/// (`planTiles`).
pub fn plan_tiles(settings: &SplitSettings, meta: &ItemMeta) -> Vec<Tile> {
    let (width, height) = meta.display_size();
    let columns = settings.columns.min(width);
    let rows = settings.rows.min(height);
    if columns == 0 || rows == 0 {
        return Vec::new();
    }
    let xs = edges(width, columns);
    let ys = edges(height, rows);
    let total = columns * rows;
    let digits = total.to_string().len();
    (0..total)
        .map(|index| {
            let column = (index % columns) as usize;
            let row = (index / columns) as usize;
            Tile {
                name: name_with_suffix(&meta.name, &format!("-{:0digits$}", index + 1)),
                x: xs[column],
                y: ys[row],
                width: xs[column + 1] - xs[column],
                height: ys[row + 1] - ys[row],
            }
        })
        .collect()
}

/// The Split / Tile node. A grid of one tile passes the item on untouched.
pub struct Split {
    settings: SplitSettings,
}

impl Split {
    /// Split / Tile with its settings.
    pub fn new(settings: SplitSettings) -> Self {
        Self { settings }
    }
}

impl Node for Split {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Split / Tile"));
        };
        let image = image_of(&item, "Split / Tile")?;
        let tiles = plan_tiles(&self.settings, &item.meta);
        if tiles.len() <= 1 {
            return Ok(vec![NodeResult::out(item)]);
        }
        let upright = pixels_of(image, context)?
            .as_ref()
            .clone()
            .apply_orientation(item.meta.orientation());
        let mut results = Vec::with_capacity(tiles.len());
        for tile in tiles {
            let pixels = upright.crop(tile.x, tile.y, tile.width, tile.height);
            let mut result = with_upright_pixels(&item, image, pixels);
            result.meta.name = tile.name;
            results.push(NodeResult::out(result));
        }
        Ok(results)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::Harness;
    use crate::source::tests::pixel_item;

    fn split(columns: u32, rows: u32) -> Split {
        Split::new(SplitSettings { columns, rows })
    }

    #[test]
    fn names_take_the_suffix_before_the_extension() {
        assert_eq!(name_with_suffix("trip/photo.jpg", "-1"), "trip/photo-1.jpg");
        assert_eq!(name_with_suffix("trip.v2/photo", "-1"), "trip.v2/photo-1");
        assert_eq!(name_with_suffix(".hidden", "-1"), ".hidden-1");
    }

    #[test]
    fn edges_spread_leftover_pixels() {
        assert_eq!(edges(10, 3), [0, 3, 7, 10]);
        assert_eq!(edges(48, 3), [0, 16, 32, 48]);
    }

    #[test]
    fn plans_number_tiles_with_padding() {
        let item = pixel_item("a.png", 48, 32, 1);
        let tiles = plan_tiles(
            &SplitSettings {
                columns: 4,
                rows: 3,
            },
            &item.meta,
        );
        assert_eq!(tiles.len(), 12);
        assert_eq!(tiles[0].name, "a-01.png");
        assert_eq!(tiles[11].name, "a-12.png");
        assert_eq!(
            (tiles[5].x, tiles[5].y, tiles[5].width, tiles[5].height),
            (12, 11, 12, 10)
        );
        // Never more tiles than pixels.
        let thin = pixel_item("b.png", 2, 1, 1);
        assert_eq!(
            plan_tiles(
                &SplitSettings {
                    columns: 20,
                    rows: 20
                },
                &thin.meta
            )
            .len(),
            2
        );
    }

    #[test]
    fn tiles_are_cut_from_the_upright_image() {
        // Stored 4 by 2 with orientation 6: upright 2 wide and 4 tall, red on top.
        let results = Harness::new()
            .run(&split(1, 2), pixel_item("a.png", 4, 2, 6), None)
            .unwrap();
        let items: Vec<_> = results
            .into_iter()
            .map(|result| match result {
                NodeResult::Output { item, .. } => item,
                NodeResult::Passed { .. } | NodeResult::Failed { .. } => panic!("expected items"),
            })
            .collect();
        let names: Vec<&str> = items.iter().map(|item| item.meta.name.as_str()).collect();
        assert_eq!(names, ["a-1.png", "a-2.png"]);
        let top = items[0].image().unwrap().pixels.get().unwrap().clone();
        let bottom = items[1].image().unwrap().pixels.get().unwrap().clone();
        assert_eq!(
            (top.width, top.height, items[0].meta.orientation),
            (2, 2, Some(1))
        );
        assert_eq!(top.pixel(1, 1), Some([255, 0, 0, 255]));
        assert_eq!(bottom.pixel(0, 0), Some([0, 0, 255, 255]));
    }

    #[test]
    fn one_tile_passes_the_item_on() {
        let item = pixel_item("a.png", 4, 2, 1);
        let cell = item.image().unwrap().pixels.clone();
        let results = Harness::new().run(&split(1, 1), item, None).unwrap();
        let (_, same) = crate::node::testing::only_output(results);
        assert_eq!(same.meta.name, "a.png");
        assert!(std::sync::Arc::ptr_eq(&cell, &same.image().unwrap().pixels));
    }
}
