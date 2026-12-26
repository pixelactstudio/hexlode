//! Deduplicate: a combining node that passes the first (or largest) image of each group of
//! duplicates on by Unique and the rest by Duplicates, by reference (ADR 0011). Exact mode compares
//! a hash of every pixel; near mode compares difference hashes, colours and shapes, as
//! `images/fingerprint.ts` does.

use std::collections::BTreeMap;
use std::sync::Arc;

use hexlode_format::catalogue::DeduplicateSettings;
use hexlode_format::catalogue::OUTPUT_PORT_ID;
use hexlode_format::catalogue::input::{DUPLICATES_PORT, DeduplicateKeep, DeduplicateMode};
use hexlode_format::catalogue::size::ResizeMethod;
use serde_json::Value;

use super::resize::scale;
use crate::compose::{Rgba, WHITE, flatten, luma_of};
use crate::error::NodeError;
use crate::image::{image_of, pixels_of};
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;

const LABEL: &str = "Deduplicate";

/// Neighbouring levels must differ by more than this to set a bit, so noise does not flip it.
const DHASH_DEAD_ZONE: f64 = 2.0;
/// The difference hash compares neighbours on a grid this many cells across and down.
const DHASH_GRID: u32 = 16;
/// 16 by 16 cells, compared across and down, in 32-bit words.
const DHASH_WORDS: usize = 16;
/// Cells across and down of the colour thumbnail.
const COLOUR_GRID: u32 = 8;
/// How far a cell's red, green or blue may differ between near duplicates, for recompression.
const COLOUR_LIMIT: u8 = 20;
/// How far apart the width to height ratios may be, in percent, for the rounding of a resized
/// copy.
const SHAPE_TOLERANCE: u64 = 3;
const BLACK: Rgba = [0, 0, 0, 255];

/// A fingerprint: exact hashes compare equal, near ones by distance.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Fingerprint {
    Exact(u64, u64),
    Near {
        hash: [u32; DHASH_WORDS],
        colours: Vec<u8>,
        width: u32,
        height: u32,
    },
}

/// The browser's 53-bit mix of the dimensions and the pixels as little-endian words (`mix`).
fn mix(pixels: &Pixels, seed: u32) -> u64 {
    let mut h1: u32 = 0xdead_beef ^ seed;
    let mut h2: u32 = 0x41c6_ce57 ^ seed;
    let mut take = |value: u32| {
        h1 = (h1 ^ value).wrapping_mul(2_654_435_761);
        h2 = (h2 ^ value).wrapping_mul(1_597_334_677);
    };
    take(pixels.width);
    take(pixels.height);
    for word in pixels.data.as_chunks::<4>().0 {
        take(u32::from_le_bytes(*word));
    }
    h1 = (h1 ^ (h1 >> 16)).wrapping_mul(2_246_822_507)
        ^ (h2 ^ (h2 >> 13)).wrapping_mul(3_266_489_909);
    h2 = (h2 ^ (h2 >> 16)).wrapping_mul(2_246_822_507)
        ^ (h1 ^ (h1 >> 13)).wrapping_mul(3_266_489_909);
    (u64::from(h2 & 0x1f_ffff) << 32) | u64::from(h1)
}

/// A 106-bit hash of the dimensions and every pixel (`exactHash`).
pub(crate) fn exact_hash(pixels: &Pixels) -> Fingerprint {
    Fingerprint::Exact(mix(pixels, 1), mix(pixels, 2))
}

/// Luminance of the image squeezed to `width` by `height` cells, on white (`levels`).
fn levels(flat: &Pixels, width: u32, height: u32) -> Result<Vec<f64>, NodeError> {
    let small = scale(flat, width, height, ResizeMethod::Triangle)?;
    Ok(small
        .data
        .as_chunks::<4>()
        .0
        .iter()
        .map(|pixel| luma_of(pixel[0], pixel[1], pixel[2]))
        .collect())
}

/// A 512-bit difference hash: on a 16 by 16 grid, is each cell lighter than the cell to its
/// right, and than the cell below it (`differenceHash`).
pub(crate) fn difference_hash(pixels: &Pixels) -> Result<[u32; DHASH_WORDS], NodeError> {
    let n = DHASH_GRID as usize;
    let flat = flatten(pixels, WHITE);
    let mut bits = [0_u32; DHASH_WORDS];
    let mut bit = 0_usize;
    let mut set = |on: bool| {
        if on && let Some(word) = bits.get_mut(bit >> 5) {
            *word |= 1 << (bit & 31);
        }
        bit += 1;
    };
    let level = |values: &[f64], at: usize| values.get(at).copied().unwrap_or(0.0);
    let across = levels(&flat, DHASH_GRID + 1, DHASH_GRID)?;
    for y in 0..n {
        for x in 0..n {
            let at = y * (n + 1) + x;
            set(level(&across, at) - level(&across, at + 1) > DHASH_DEAD_ZONE);
        }
    }
    let down = levels(&flat, DHASH_GRID, DHASH_GRID + 1)?;
    for y in 0..n {
        for x in 0..n {
            let at = y * n + x;
            set(level(&down, at) - level(&down, at + n) > DHASH_DEAD_ZONE);
        }
    }
    Ok(bits)
}

/// The image squeezed to a few cells, on white and on black so transparency shows
/// (`colourSamples`).
fn colour_samples(pixels: &Pixels) -> Result<Vec<u8>, NodeError> {
    let mut samples = Vec::new();
    for under in [WHITE, BLACK] {
        let flat = flatten(pixels, under);
        let small = scale(&flat, COLOUR_GRID, COLOUR_GRID, ResizeMethod::Triangle)?;
        samples.extend_from_slice(&small.data);
    }
    Ok(samples)
}

/// The fingerprint of near mode (`nearFingerprint`).
fn near_fingerprint(pixels: &Pixels) -> Result<Fingerprint, NodeError> {
    Ok(Fingerprint::Near {
        hash: difference_hash(pixels)?,
        colours: colour_samples(pixels)?,
        width: pixels.width,
        height: pixels.height,
    })
}

/// The share of bits that differ between two difference hashes, from 0 to 1 (`hashDistance`).
pub(crate) fn hash_distance(a: &[u32; DHASH_WORDS], b: &[u32; DHASH_WORDS]) -> f64 {
    let differing: u32 = a.iter().zip(b).map(|(a, b)| (a ^ b).count_ones()).sum();
    f64::from(differing) / (DHASH_WORDS * 32) as f64
}

/// A group of duplicates: the fingerprint of its first image and the image that stays.
struct Group {
    fingerprint: Fingerprint,
    kept: usize,
    area: u64,
    name: String,
}

/// The Deduplicate node.
pub struct Deduplicate {
    settings: DeduplicateSettings,
}

impl Deduplicate {
    /// Deduplicate with its settings.
    pub fn new(settings: DeduplicateSettings) -> Self {
        Self { settings }
    }

    fn matches(&self, group: &Fingerprint, fingerprint: &Fingerprint) -> bool {
        match (group, fingerprint) {
            (
                Fingerprint::Near {
                    hash,
                    colours,
                    width,
                    height,
                },
                Fingerprint::Near {
                    hash: other_hash,
                    colours: other_colours,
                    width: other_width,
                    height: other_height,
                },
            ) => {
                let across = u64::from(*width) * u64::from(*other_height);
                let down = u64::from(*other_width) * u64::from(*height);
                across.abs_diff(down) * 100 <= across.max(down) * SHAPE_TOLERANCE
                    && colours
                        .iter()
                        .zip(other_colours)
                        .all(|(a, b)| a.abs_diff(*b) <= COLOUR_LIMIT)
                    && hash_distance(hash, other_hash) <= self.settings.difference / 100.0
            }
            _ => group == fingerprint,
        }
    }
}

impl Node for Deduplicate {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::All { items, count } = input else {
            return Err(NodeError::wrong_item(LABEL));
        };
        let mut groups: Vec<Group> = Vec::new();
        let mut group_of: Vec<usize> = Vec::with_capacity(count.min(1 << 16));
        let mut names: Vec<String> = Vec::with_capacity(count.min(1 << 16));
        // Each usable item's input index, beside its group and name.
        let mut inputs: Vec<usize> = Vec::with_capacity(count.min(1 << 16));
        let mut failed = Vec::new();
        for (index, item) in items.enumerate() {
            let image = image_of(&item, LABEL)?;
            // As shown, so a photo and its copy saved upright match.
            let pixels = match pixels_of(image, context) {
                Ok(stored) if item.meta.orientation() == 1 => stored,
                Ok(stored) => Arc::new(
                    stored
                        .as_ref()
                        .clone()
                        .apply_orientation(item.meta.orientation()),
                ),
                Err(error) => {
                    failed.push(NodeResult::Failed {
                        input: index,
                        error,
                    });
                    continue;
                }
            };
            inputs.push(index);
            let fingerprint = match self.settings.mode {
                DeduplicateMode::Exact => exact_hash(&pixels),
                DeduplicateMode::Near => near_fingerprint(&pixels)?,
            };
            let area = u64::from(pixels.width) * u64::from(pixels.height);
            names.push(item.meta.name.clone());
            match groups
                .iter()
                .position(|group| self.matches(&group.fingerprint, &fingerprint))
            {
                None => {
                    group_of.push(groups.len());
                    groups.push(Group {
                        fingerprint,
                        kept: index,
                        area,
                        name: item.meta.name,
                    });
                }
                Some(found) => {
                    group_of.push(found);
                    if let Some(group) = groups.get_mut(found)
                        && self.settings.keep == DeduplicateKeep::Largest
                        && area > group.area
                    {
                        group.kept = index;
                        group.area = area;
                        group.name = item.meta.name;
                    }
                }
            }
        }
        let mut results = Vec::with_capacity(group_of.len());
        for (position, (group, input)) in group_of.into_iter().zip(inputs).enumerate() {
            let Some(group) = groups.get(group) else {
                continue;
            };
            let kept = group.kept == input;
            if !kept && let Some(name) = names.get(position) {
                let mut fields = BTreeMap::new();
                fields.insert("duplicateOf".to_owned(), Value::String(group.name.clone()));
                context.record(name.clone(), fields);
            }
            results.push(NodeResult::Passed {
                port: if kept {
                    OUTPUT_PORT_ID
                } else {
                    DUPLICATES_PORT
                }
                .to_owned(),
                input,
            });
        }
        results.append(&mut failed);
        Ok(results)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::captured::testing::{records, run_all};
    use crate::node::testing::Harness;
    use crate::source::tests::{alpha_item, halves, pixel_item};

    fn node(mode: DeduplicateMode, keep: DeduplicateKeep) -> Deduplicate {
        Deduplicate::new(DeduplicateSettings {
            mode,
            difference: 8.0,
            keep,
        })
    }

    fn ports(results: &[NodeResult]) -> Vec<(String, usize)> {
        results
            .iter()
            .map(|result| match result {
                NodeResult::Passed { port, input } => (port.clone(), *input),
                NodeResult::Output { .. } | NodeResult::Failed { .. } => {
                    panic!("expected a passed input")
                }
            })
            .collect()
    }

    #[test]
    fn exact_hashes_tell_identical_pixels_apart_from_any_change() {
        let first = exact_hash(&halves(8, 4));
        assert_eq!(first, exact_hash(&halves(8, 4)));
        let mut changed = halves(8, 4);
        changed.data[0] = 254;
        assert_ne!(first, exact_hash(&changed));
        // The same bytes in another shape differ too.
        assert_ne!(first, exact_hash(&halves(4, 8)));
    }

    #[test]
    fn difference_hashes_survive_resizing_but_not_another_picture() {
        let large = difference_hash(&halves(96, 64)).unwrap();
        let small = difference_hash(&halves(48, 32)).unwrap();
        assert!(hash_distance(&large, &small) <= 0.02);
        let mut flipped = halves(48, 32);
        for pixel in flipped.data.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
        }
        let other = difference_hash(&flipped).unwrap();
        assert!(hash_distance(&small, &other) > 0.0);
        assert!((hash_distance(&small, &small)).abs() < f64::EPSILON);
    }

    #[test]
    fn exact_duplicates_leave_by_duplicates_and_name_what_they_copy() {
        let harness = Harness::new();
        let results = run_all(
            &harness,
            &node(DeduplicateMode::Exact, DeduplicateKeep::First),
            vec![
                pixel_item("a.png", 8, 4, 1),
                pixel_item("b.png", 8, 4, 1),
                alpha_item(),
            ],
        )
        .unwrap();
        assert_eq!(
            ports(&results),
            [
                ("out".to_owned(), 0),
                ("duplicates".to_owned(), 1),
                ("out".to_owned(), 2)
            ]
        );
        let records = records(&harness);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].0, "b.png");
        assert_eq!(records[0].1["duplicateOf"], "a.png");
    }

    #[test]
    fn keeping_the_largest_moves_the_group_to_the_bigger_copy() {
        let harness = Harness::new();
        let results = run_all(
            &harness,
            &node(DeduplicateMode::Near, DeduplicateKeep::Largest),
            vec![
                pixel_item("small.png", 48, 32, 1),
                pixel_item("large.png", 96, 64, 1),
            ],
        )
        .unwrap();
        assert_eq!(
            ports(&results),
            [("duplicates".to_owned(), 0), ("out".to_owned(), 1)]
        );
        assert_eq!(records(&harness)[0].1["duplicateOf"], "large.png");
    }
}
