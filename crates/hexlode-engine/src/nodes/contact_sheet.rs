//! Contact sheet: a combining node that lays every image out in a grid, on as many sheets as the
//! size limits need, optionally with each file name under its image. A name with characters the
//! bundled fonts cannot draw shows `?` for them, and the run warns once.

use hexlode_format::ItemFormat;
use hexlode_format::catalogue::ContactSheetSettings;
use hexlode_format::catalogue::output::{EncoderSettings, SheetFormat, SquareFit};
use hexlode_format::catalogue::overlay::WatermarkFont;
use hexlode_format::catalogue::size::ResizeMethod;

use super::resize::scale;
use crate::compose::{Rgba, canvas, draw_over, luma_of, rgba_of};
use crate::error::{NodeError, codes};
use crate::file_item::{drawn_image, leaf_of, stem_of};
use crate::image::{encode_image, image_of, pixels_of};
use crate::item::SourceMeta;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;
use crate::text::{self, TEXT_NOT_DRAWN, TextStyle, Undrawable};

const LABEL: &str = "Contact sheet";

/// The longest side of a sheet (`MAX_SHEET_EDGE`).
pub const MAX_SHEET_EDGE: u64 = 16_000;
/// The most pixels in a sheet (`MAX_SHEET_PIXELS`).
pub const MAX_SHEET_PIXELS: u64 = 50_000_000;

/// Where things go on a sheet (`layout`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Layout {
    pub font_size: u32,
    pub label_height: u32,
    pub width: u32,
    pub row_height: u32,
    pub per_sheet: u64,
}

pub(crate) fn layout(settings: &ContactSheetSettings) -> Layout {
    let font_size = (f64::from(settings.cell) * 0.08).round().max(9.0) as u32;
    let label_height = if settings.labels {
        (f64::from(font_size) * 1.5).round() as u32
    } else {
        0
    };
    let columns = u64::from(settings.columns.max(1));
    let cell = u64::from(settings.cell);
    let gap = u64::from(settings.gap);
    let width = columns * (cell + gap) + gap;
    let row_height = (cell + u64::from(label_height) + gap).max(1);
    let fitting = (MAX_SHEET_EDGE.saturating_sub(gap) / row_height)
        .min(MAX_SHEET_PIXELS / (width * row_height).max(1))
        .max(1);
    let rows = if settings.rows > 0 {
        u64::from(settings.rows).min(fitting)
    } else {
        fitting
    };
    Layout {
        font_size,
        label_height,
        width: u32::try_from(width).unwrap_or(u32::MAX),
        row_height: u32::try_from(row_height).unwrap_or(u32::MAX),
        per_sheet: rows * columns,
    }
}

/// The image scaled to fit inside, or to fill, a square cell (`fitCell`).
fn fit_cell(pixels: &Pixels, cell: u32, fit: SquareFit) -> Result<Pixels, NodeError> {
    let across = f64::from(cell) / f64::from(pixels.width);
    let down = f64::from(cell) / f64::from(pixels.height);
    let factor = if fit == SquareFit::Contain {
        across.min(down)
    } else {
        across.max(down)
    };
    let width = (f64::from(pixels.width) * factor).round().max(1.0) as u32;
    let height = (f64::from(pixels.height) * factor).round().max(1.0) as u32;
    let scaled = if width == pixels.width && height == pixels.height {
        pixels.clone()
    } else {
        scale(pixels, width, height, ResizeMethod::Lanczos3)?
    };
    if fit == SquareFit::Contain {
        return Ok(scaled);
    }
    let side = cell.min(width).min(height);
    Ok(scaled.crop((width - side) / 2, (height - side) / 2, side, side))
}

/// The file name, shortened with an ellipsis until it fits the cell (`label`), and what of it had
/// to be replaced with `?`.
fn label(
    name: &str,
    cell: u32,
    font_size: u32,
    colour: Rgba,
    max_pixels: u64,
) -> Result<(Pixels, Undrawable), NodeError> {
    let font = WatermarkFont::SansSerif;
    let (mut shown, missing) = text::drawable(leaf_of(name), font)?;
    let characters: Vec<char> = shown.chars().collect();
    let mut keep = characters.len().saturating_sub(1);
    while text::width(&shown, font, font_size, false)? > u64::from(cell) && keep > 0 {
        shown = characters[..keep].iter().collect::<String>() + "…";
        keep -= 1;
    }
    let style = TextStyle {
        size: font_size,
        colour,
        bold: false,
        font,
        angle: 0.0,
    };
    Ok((text::render(&shown, &style, max_pixels)?, missing))
}

/// The format and encoder of the sheet.
fn sheet_format(format: SheetFormat) -> ItemFormat {
    match format {
        SheetFormat::Jpeg => ItemFormat::Jpeg,
        SheetFormat::Png => ItemFormat::Png,
        SheetFormat::Webp => ItemFormat::Webp,
    }
}

/// The Contact sheet node.
pub struct ContactSheet {
    settings: ContactSheetSettings,
}

/// A sheet being filled, and the bytes of every image placed so far.
struct Sheet {
    pixels: Pixels,
    bytes_in: u64,
}

impl ContactSheet {
    /// Contact sheet with its settings.
    pub fn new(settings: ContactSheetSettings) -> Self {
        Self { settings }
    }

    fn finish(
        &self,
        sheet: Sheet,
        name: String,
        context: &NodeContext<'_>,
    ) -> Result<NodeResult, NodeError> {
        let format = sheet_format(self.settings.format);
        let encoder = EncoderSettings::default_for(format).ok_or_else(|| {
            NodeError::new(
                codes::UNSUPPORTED_FORMAT,
                format!("Hexlode cannot write {}.", format.label()),
            )
        })?;
        let source = SourceMeta {
            size: sheet.bytes_in,
            format,
            width: None,
            height: None,
        };
        let item = drawn_image(name, format, sheet.pixels, source);
        let image = image_of(&item, LABEL)?;
        Ok(NodeResult::out(encode_image(
            &item, image, &encoder, context,
        )?))
    }
}

impl Node for ContactSheet {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::All { items, count } = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let settings = &self.settings;
        let plan = layout(settings);
        let columns = u64::from(settings.columns.max(1));
        let background = rgba_of(&settings.background);
        let ink: Rgba = if luma_of(background[0], background[1], background[2]) < 128.0 {
            [255, 255, 255, 255]
        } else {
            [51, 51, 51, 255]
        };
        let count = count as u64;
        let sheets = count.div_ceil(plan.per_sheet).max(1);
        let trimmed = settings.name.trim();
        let base = stem_of(if trimmed.is_empty() {
            "contact-sheet"
        } else {
            trimmed
        })
        .to_owned();
        let extension = settings.format.as_str();
        let name_of = |number: usize| {
            if sheets > 1 {
                format!("{base}-{number}.{extension}")
            } else {
                format!("{base}.{extension}")
            }
        };
        let max_label_pixels = context.limits().max_decode_bytes / 4;
        let cell = i64::from(settings.cell);
        let gap = i64::from(settings.gap);
        let mut outputs: Vec<NodeResult> = Vec::new();
        let mut sheet: Option<Sheet> = None;
        let mut placed: u64 = 0;
        let mut failed = Vec::new();
        let mut missing = Undrawable::default();
        for (input, item) in items.enumerate() {
            let image = image_of(&item, LABEL)?;
            let stored = match pixels_of(image, context) {
                Ok(stored) => stored,
                Err(error) => {
                    failed.push(NodeResult::Failed { input, error });
                    continue;
                }
            };
            let slot = placed % plan.per_sheet;
            if slot == 0 {
                // The browser counts the bytes of every image so far, not only this sheet's.
                let carried = sheet.as_ref().map_or(0, |done| done.bytes_in);
                if let Some(done) = sheet.take() {
                    outputs.push(self.finish(done, name_of(outputs.len() + 1), context)?);
                }
                let left = count.saturating_sub(placed + failed.len() as u64).max(1);
                let rows = left.min(plan.per_sheet).div_ceil(columns);
                let height = rows * u64::from(plan.row_height) + u64::from(settings.gap);
                let height = u32::try_from(height).map_err(|_| too_large())?;
                let pixels = canvas(plan.width, height, background).ok_or_else(too_large)?;
                sheet = Some(Sheet {
                    pixels,
                    bytes_in: carried,
                });
            }
            let Some(target) = sheet.as_mut() else {
                continue;
            };
            let column = i64::try_from(slot % columns).unwrap_or(0);
            let row = i64::try_from(slot / columns).unwrap_or(0);
            let x = gap + column * (cell + gap);
            let y = gap + row * i64::from(plan.row_height);
            let upright = stored
                .as_ref()
                .clone()
                .apply_orientation(item.meta.orientation());
            let fitted = fit_cell(&upright, settings.cell, settings.fit)?;
            draw_over(
                &mut target.pixels,
                &fitted,
                x + (cell - i64::from(fitted.width)).div_euclid(2),
                y + (cell - i64::from(fitted.height)).div_euclid(2),
                1.0,
            );
            if settings.labels {
                let (text, replaced) = label(
                    &item.meta.name,
                    settings.cell,
                    plan.font_size,
                    ink,
                    max_label_pixels,
                )?;
                missing.merge(&replaced);
                draw_over(
                    &mut target.pixels,
                    &text,
                    x + (cell - i64::from(text.width)).div_euclid(2),
                    y + cell
                        + (i64::from(plan.label_height) - i64::from(text.height)).div_euclid(2),
                    1.0,
                );
            }
            target.bytes_in = target.bytes_in.saturating_add(item.meta.size.unwrap_or(0));
            placed += 1;
        }
        if let Some(mut done) = sheet.take() {
            // Images that failed leave no empty rows at the end of the last sheet.
            let rows = ((placed - 1) % plan.per_sheet + 1).div_ceil(columns);
            let height = rows * u64::from(plan.row_height) + u64::from(settings.gap);
            let height = u32::try_from(height).map_err(|_| too_large())?;
            if height < done.pixels.height {
                done.pixels = done.pixels.crop(0, 0, done.pixels.width, height);
            }
            outputs.push(self.finish(done, name_of(outputs.len() + 1), context)?);
        }
        if !missing.is_empty() {
            context.warn(
                TEXT_NOT_DRAWN,
                format!(
                    "Labels show ? for what the native engine cannot draw: {}.",
                    missing.describe()
                ),
            );
        }
        outputs.append(&mut failed);
        Ok(outputs)
    }
}

fn too_large() -> NodeError {
    NodeError::new(
        codes::MEMORY_BUDGET,
        "The contact sheet does not fit in memory.",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::captured::testing::{outputs, run_all};
    use crate::events::RunEvent;
    use crate::item::{Item, Payload};
    use crate::limits::ItemLimits;
    use crate::node::testing::Harness;
    use crate::source::tests::{alpha_item, pixel_item};

    fn settings() -> ContactSheetSettings {
        ContactSheetSettings {
            columns: 2,
            cell: 64,
            gap: 8,
            format: SheetFormat::Png,
            ..ContactSheetSettings::default()
        }
    }

    fn decoded(item: &Item) -> Pixels {
        let Payload::Image(image) = &item.payload else {
            panic!("expected an image");
        };
        crate::codec::decode(image.encoded.as_ref().unwrap(), &ItemLimits::default()).unwrap()
    }

    fn three() -> Vec<Item> {
        vec![
            pixel_item("a.png", 48, 32, 1),
            pixel_item("b.png", 32, 48, 1),
            alpha_item(),
        ]
    }

    #[test]
    fn layouts_fit_the_size_limits() {
        let plan = layout(&ContactSheetSettings::default());
        // 4 columns of 320 and gaps of 8: 1320 wide, rows of 328.
        assert_eq!(
            (
                plan.width,
                plan.row_height,
                plan.font_size,
                plan.label_height
            ),
            (1320, 328, 26, 0)
        );
        assert_eq!(plan.per_sheet, 4 * 48);
        let labelled = layout(&ContactSheetSettings {
            labels: true,
            rows: 2,
            ..ContactSheetSettings::default()
        });
        assert_eq!(
            (
                labelled.label_height,
                labelled.row_height,
                labelled.per_sheet
            ),
            (39, 367, 8)
        );
    }

    #[test]
    fn images_sit_centred_in_their_cells() {
        let harness = Harness::new();
        let results = outputs(run_all(&harness, &ContactSheet::new(settings()), three()).unwrap());
        assert_eq!(results.len(), 1);
        let (port, sheet) = &results[0];
        assert_eq!(port, "out");
        assert_eq!(sheet.meta.name, "contact-sheet.png");
        assert_eq!(sheet.meta.format, ItemFormat::Png);
        assert_eq!(sheet.meta.source.format, ItemFormat::Png);
        let pixels = decoded(sheet);
        // Two columns of 64 with gaps of 8, two rows.
        assert_eq!((pixels.width, pixels.height), (152, 152));
        let white = Some([255, 255, 255, 255]);
        // The first image, 64 by 43, sits 10 pixels down in its cell.
        assert_eq!(pixels.pixel(20, 12), white);
        assert_eq!(pixels.pixel(20, 40), Some([255, 0, 0, 255]));
        assert_eq!(pixels.pixel(60, 40), Some([0, 0, 255, 255]));
        // The second, 43 by 64, sits 10 pixels across in its cell.
        assert_eq!(pixels.pixel(82, 40), white);
        assert_eq!(pixels.pixel(100, 40), Some([255, 0, 0, 255]));
        // The third, transparent at the top, shows the sheet's colour there.
        assert_eq!(pixels.pixel(30, 90), white);
        assert_eq!(pixels.pixel(20, 130), Some([255, 0, 0, 255]));
    }

    #[test]
    fn rows_beyond_a_sheet_start_another_with_numbered_names() {
        let harness = Harness::new();
        let settings = ContactSheetSettings {
            rows: 1,
            name: "trip/proofs.jpg".to_owned(),
            format: SheetFormat::Jpeg,
            fit: SquareFit::Cover,
            ..settings()
        };
        let results = outputs(run_all(&harness, &ContactSheet::new(settings), three()).unwrap());
        let names: Vec<&str> = results
            .iter()
            .map(|(_, item)| item.meta.name.as_str())
            .collect();
        assert_eq!(names, ["proofs-1.jpg", "proofs-2.jpg"]);
        assert_eq!(
            (decoded(&results[0].1).width, decoded(&results[0].1).height),
            (152, 80)
        );
        assert_eq!(
            (decoded(&results[1].1).width, decoded(&results[1].1).height),
            (152, 80)
        );
    }

    #[test]
    fn labels_add_room_under_each_cell() {
        let harness = Harness::new();
        let settings = ContactSheetSettings {
            labels: true,
            background: "#000000".to_owned(),
            ..settings()
        };
        let results = outputs(run_all(&harness, &ContactSheet::new(settings), three()).unwrap());
        let pixels = decoded(&results[0].1);
        // Font size 9, labels 14 high: rows of 86.
        assert_eq!((pixels.width, pixels.height), (152, 180));
        // Some light ink under the first cell, on the black sheet.
        let inked =
            (8..72).any(|x| (72..86).any(|y| pixels.pixel(x, y).is_some_and(|p| p[0] > 128)));
        assert!(inked);
    }

    #[test]
    fn long_names_are_shortened_to_the_cell() {
        let (shortened, missing) = label(
            "folder/a-very-long-file-name-indeed.png",
            40,
            9,
            [0, 0, 0, 255],
            1 << 20,
        )
        .unwrap();
        assert!(u64::from(shortened.width) <= 40 + 4);
        assert!(missing.is_empty());
    }

    #[test]
    fn labels_show_question_marks_and_warn_once() {
        let labelled = ContactSheetSettings {
            labels: true,
            cell: 160,
            ..settings()
        };
        let sheet_of = |names: [&str; 2]| {
            let harness = Harness::new();
            let items = names.map(|name| pixel_item(name, 48, 32, 1)).to_vec();
            let results =
                outputs(run_all(&harness, &ContactSheet::new(labelled.clone()), items).unwrap());
            let messages: Vec<String> = harness
                .events
                .lock()
                .unwrap()
                .iter()
                .filter_map(|event| match event {
                    RunEvent::NodeWarning { warning, .. } => Some(warning.message.clone()),
                    _ => None,
                })
                .collect();
            (decoded(&results[0].1), harness.warnings(), messages)
        };
        let (drawn, codes, messages) = sheet_of(["漢.png", "שלום.png"]);
        let (marks, none, _) = sheet_of(["?.png", "????.png"]);
        assert_eq!(drawn, marks);
        assert_eq!(none, Vec::<String>::new());
        assert_eq!(codes, [TEXT_NOT_DRAWN]);
        assert!(messages[0].contains("Hebrew"), "{}", messages[0]);
        assert!(messages[0].contains("“漢”"), "{}", messages[0]);
    }
}
