//! Pixel work the colour, shape and overlay nodes share, ported from `packages/core/src/images/`:
//! colours (`colour.ts`), tone curves and filters (`tone.ts`), blurs (`blur.ts`), compositing
//! (`compose.ts`), outlines (`shape.ts`) and palettes (`palette.ts`).
//!
//! The browser keeps pixels in `Uint8ClampedArray`s, so every value written to a pixel is clamped
//! to 0..=255 and rounded half to even ([`colour::clamped`]), and `Math.round` rounds half up
//! ([`colour::js_round`]). The ports keep both, so results match the browser's to the level.

pub(crate) mod blur;
pub(crate) mod colour;
pub(crate) mod compose;
pub(crate) mod palette;
pub(crate) mod shape;
pub(crate) mod tone;

use crate::error::{NodeError, codes};
use crate::limits::ItemLimits;

/// Checks that an image a node is about to make fits the item limits, and returns its size.
/// Sizes come in as `u64` so sums and products made from settings cannot wrap first.
pub(crate) fn checked_size(
    limits: &ItemLimits,
    width: u64,
    height: u64,
) -> Result<(u32, u32), NodeError> {
    let too_large = || {
        NodeError::new(
            codes::INVALID_DIMENSIONS,
            format!(
                "The result would be {width} by {height} pixels, larger than Hexlode can make."
            ),
        )
    };
    let width32 = u32::try_from(width).map_err(|_| too_large())?;
    let height32 = u32::try_from(height).map_err(|_| too_large())?;
    if limits.allows_size(width32, height32) {
        Ok((width32, height32))
    } else {
        Err(too_large())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_are_checked_against_the_limits() {
        let limits = ItemLimits::default();
        assert_eq!(checked_size(&limits, 48, 32).unwrap(), (48, 32));
        let error = checked_size(&limits, 16_384, 1).unwrap_err();
        assert_eq!(error.code, codes::INVALID_DIMENSIONS);
        assert!(checked_size(&limits, 0, 1).is_err());
        assert!(checked_size(&limits, u64::MAX, 1).is_err());
    }
}
