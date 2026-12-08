//! Resize: by width, height, percent or longest edge, with fit, fill or exact modes.

use fast_image_resize::images::{Image as ResizedImage, ImageRef};
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use hexlode_format::catalogue::ResizeSettings;
use hexlode_format::catalogue::size::{ResizeFit, ResizeMethod, ResizeMode};

use crate::error::{NodeError, codes};
use crate::image::{image_of, pixels_of, with_pixels};
use crate::item::ItemMeta;
use crate::node::{Node, NodeContext, NodeInput, NodeResult};
use crate::pixels::Pixels;

/// An area to keep after scaling.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CropArea {
    /// Left edge.
    pub x: u32,
    /// Top edge.
    pub y: u32,
    /// Width.
    pub width: u32,
    /// Height.
    pub height: u32,
}

/// The size to scale to, and for fill, the area to keep afterwards (`ResizePlan`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResizePlan {
    /// Width to scale to.
    pub width: u32,
    /// Height to scale to.
    pub height: u32,
    /// Area to keep after scaling.
    pub crop: Option<CropArea>,
}

/// `Math.max(1, Math.round(value))`, kept within the largest image side.
fn round(value: f64) -> u32 {
    value.round().clamp(1.0, f64::from(u32::MAX)) as u32
}

/// Plans a resize in upright (displayed) dimensions (`planResize`).
pub fn plan_resize(settings: &ResizeSettings, width: u32, height: u32) -> ResizePlan {
    let (w, h) = (f64::from(width), f64::from(height));
    let limit = |scale: f64| {
        if settings.allow_upscale {
            scale
        } else {
            scale.min(1.0)
        }
    };
    let scaled = |scale: f64| ResizePlan {
        width: round(w * scale),
        height: round(h * scale),
        crop: None,
    };
    match settings.mode {
        ResizeMode::LongestEdge => scaled(limit(f64::from(settings.longest_edge) / w.max(h))),
        ResizeMode::Width => scaled(limit(f64::from(settings.width) / w)),
        ResizeMode::Height => scaled(limit(f64::from(settings.height) / h)),
        ResizeMode::Percent => scaled(limit(settings.percent / 100.0)),
        ResizeMode::Box => match settings.fit {
            ResizeFit::Exact => ResizePlan {
                width: if settings.allow_upscale {
                    settings.width
                } else {
                    settings.width.min(width)
                },
                height: if settings.allow_upscale {
                    settings.height
                } else {
                    settings.height.min(height)
                },
                crop: None,
            },
            ResizeFit::Fit => scaled(limit(
                (f64::from(settings.width) / w).min(f64::from(settings.height) / h),
            )),
            ResizeFit::Fill => {
                let scale =
                    limit((f64::from(settings.width) / w).max(f64::from(settings.height) / h));
                let size = scaled(scale);
                let crop_width = size.width.min(settings.width);
                let crop_height = size.height.min(settings.height);
                ResizePlan {
                    crop: Some(CropArea {
                        x: (size.width - crop_width) / 2,
                        y: (size.height - crop_height) / 2,
                        width: crop_width,
                        height: crop_height,
                    }),
                    ..size
                }
            }
        },
    }
}

/// The plan in stored pixel dimensions, for an image with an orientation tag
/// (`planStoredResize`).
pub fn plan_stored_resize(settings: &ResizeSettings, meta: &ItemMeta) -> ResizePlan {
    let width = meta.width.unwrap_or(1);
    let height = meta.height.unwrap_or(1);
    if meta.orientation() < 5 {
        return plan_resize(settings, width, height);
    }
    let plan = plan_resize(settings, height, width);
    ResizePlan {
        width: plan.height,
        height: plan.width,
        crop: plan.crop.map(|crop| CropArea {
            x: crop.y,
            y: crop.x,
            width: crop.height,
            height: crop.width,
        }),
    }
}

fn filter_of(method: ResizeMethod) -> FilterType {
    match method {
        ResizeMethod::Lanczos3 => FilterType::Lanczos3,
        ResizeMethod::Mitchell => FilterType::Mitchell,
        ResizeMethod::Catrom => FilterType::CatmullRom,
        ResizeMethod::Triangle => FilterType::Bilinear,
    }
}

/// Scales pixels with a convolution filter, treating alpha as straight.
pub(crate) fn scale(
    pixels: &Pixels,
    width: u32,
    height: u32,
    method: ResizeMethod,
) -> Result<Pixels, NodeError> {
    let failed =
        |detail: String| NodeError::new(codes::CODEC_FAILED, format!("Resizing failed: {detail}"));
    let source = ImageRef::new(pixels.width, pixels.height, &pixels.data, PixelType::U8x4)
        .map_err(|error| failed(error.to_string()))?;
    let mut target = ResizedImage::new(width, height, PixelType::U8x4);
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(filter_of(method)));
    Resizer::new()
        .resize(&source, &mut target, &options)
        .map_err(|error| failed(error.to_string()))?;
    Pixels::new(width, height, target.into_vec())
        .ok_or_else(|| failed("the result has the wrong size".to_owned()))
}

/// The Resize node.
pub struct Resize {
    settings: ResizeSettings,
}

impl Resize {
    /// Resize with its settings.
    pub fn new(settings: ResizeSettings) -> Self {
        Self { settings }
    }
}

impl Node for Resize {
    fn run(
        &self,
        input: NodeInput<'_>,
        context: &NodeContext<'_>,
    ) -> Result<Vec<NodeResult>, NodeError> {
        let NodeInput::Each(item) = input else {
            return Err(NodeError::wrong_item("Resize"));
        };
        let image = image_of(&item, "Resize")?;
        let plan = plan_stored_resize(&self.settings, &item.meta);
        let unchanged = Some(plan.width) == item.meta.width
            && Some(plan.height) == item.meta.height
            && plan.crop.is_none();
        if unchanged {
            return Ok(vec![NodeResult::out(item)]);
        }
        let stored = pixels_of(image, context)?;
        let mut pixels = if plan.width == stored.width && plan.height == stored.height {
            stored.as_ref().clone()
        } else {
            scale(&stored, plan.width, plan.height, self.settings.method)?
        };
        if let Some(crop) = plan.crop {
            pixels = pixels.crop(crop.x, crop.y, crop.width, crop.height);
        }
        Ok(vec![NodeResult::out(with_pixels(&item, image, pixels))])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::node::testing::{Harness, only_output};
    use crate::source::tests::pixel_item;

    fn settings(mode: ResizeMode, fit: ResizeFit, allow_upscale: bool) -> ResizeSettings {
        ResizeSettings {
            mode,
            longest_edge: 24,
            width: 20,
            height: 20,
            percent: 50.0,
            fit,
            method: ResizeMethod::Lanczos3,
            allow_upscale,
        }
    }

    fn size(plan: ResizePlan) -> (u32, u32) {
        (plan.width, plan.height)
    }

    #[test]
    fn plans_match_the_browser() {
        let fit = ResizeFit::Fit;
        assert_eq!(
            size(plan_resize(
                &settings(ResizeMode::LongestEdge, fit, false),
                48,
                32
            )),
            (24, 16)
        );
        assert_eq!(
            size(plan_resize(
                &settings(ResizeMode::Width, fit, false),
                48,
                32
            )),
            (20, 13)
        );
        assert_eq!(
            size(plan_resize(
                &settings(ResizeMode::Height, fit, false),
                48,
                32
            )),
            (30, 20)
        );
        assert_eq!(
            size(plan_resize(
                &settings(ResizeMode::Percent, fit, false),
                48,
                32
            )),
            (24, 16)
        );
        assert_eq!(
            size(plan_resize(&settings(ResizeMode::Box, fit, false), 48, 32)),
            (20, 13)
        );
        assert_eq!(
            size(plan_resize(
                &settings(ResizeMode::Box, ResizeFit::Exact, false),
                48,
                10
            )),
            (20, 10)
        );
        assert_eq!(
            size(plan_resize(
                &settings(ResizeMode::Width, fit, false),
                10,
                10
            )),
            (10, 10)
        );
        assert_eq!(
            size(plan_resize(&settings(ResizeMode::Width, fit, true), 10, 10)),
            (20, 20)
        );
        assert_eq!(
            size(plan_resize(
                &settings(ResizeMode::Width, fit, false),
                4000,
                1
            )),
            (20, 1)
        );
    }

    #[test]
    fn fill_crops_the_centre() {
        let plan = plan_resize(&settings(ResizeMode::Box, ResizeFit::Fill, false), 48, 32);
        assert_eq!(size(plan), (30, 20));
        assert_eq!(
            plan.crop,
            Some(CropArea {
                x: 5,
                y: 0,
                width: 20,
                height: 20
            })
        );
    }

    #[test]
    fn stored_plans_swap_for_quarter_turns() {
        let item = pixel_item("a.png", 48, 32, 6);
        let plan = plan_stored_resize(
            &settings(ResizeMode::Width, ResizeFit::Fit, false),
            &item.meta,
        );
        // Displayed 32 wide, scaled to 20 wide: 20 by 30 upright, 30 by 20 stored.
        assert_eq!(size(plan), (30, 20));
    }

    #[test]
    fn resizing_scales_the_pixels() {
        let node = Resize::new(settings(ResizeMode::LongestEdge, ResizeFit::Fit, false));
        let (_, item) = only_output(
            Harness::new()
                .run(&node, pixel_item("a.png", 48, 32, 1), None)
                .unwrap(),
        );
        assert_eq!(
            (item.meta.width, item.meta.height, item.meta.size),
            (Some(24), Some(16), None)
        );
        let pixels = item.image().unwrap().pixels.get().unwrap().clone();
        assert_eq!((pixels.width, pixels.height), (24, 16));
        // The left half stays red, the right half blue.
        assert!(pixels.pixel(2, 8).unwrap()[0] > 200);
        assert!(pixels.pixel(21, 8).unwrap()[2] > 200);
    }

    #[test]
    fn unchanged_sizes_pass_the_item_on() {
        let node = Resize::new(settings(ResizeMode::LongestEdge, ResizeFit::Fit, false));
        let item = pixel_item("a.png", 20, 10, 1);
        let (_, same) = only_output(Harness::new().run(&node, item, None).unwrap());
        assert_eq!((same.meta.width, same.meta.height), (Some(20), Some(10)));
    }
}
