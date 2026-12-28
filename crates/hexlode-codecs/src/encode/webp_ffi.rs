//! Lossy and lossless WebP encoding through libwebp's C interface.
//!
//! This is the only module of the crate with unsafe code. No pure-Rust encoder writes lossy WebP,
//! so the crate calls libwebp, built from source by `libwebp-sys`. Every pointer passed to C
//! points into memory this module owns for the whole call, and both C allocations are released
//! by `Drop`, on success and on every error path.
#![allow(unsafe_code)]

use std::ffi::{c_int, c_void};
use std::mem::MaybeUninit;

use libwebp_sys::{
    WebPConfig, WebPEncode, WebPMemoryWrite, WebPMemoryWriter, WebPMemoryWriterClear,
    WebPMemoryWriterInit, WebPPicture, WebPPictureFree, WebPPictureImportRGBA, WebPValidateConfig,
};

/// The largest side libwebp encodes.
pub(crate) const MAX_SIDE: u32 = 16_383;

#[derive(Debug, Clone, Copy)]
pub(crate) struct Settings {
    pub lossless: bool,
    /// 0 to 100.
    pub quality: f32,
    /// 0 (fast) to 6 (slow).
    pub method: u8,
    /// 0 (most change) to 100 (off). libwebp applies it to lossless encoding only.
    pub near_lossless: u8,
    /// Sharper RGB to YUV conversion, for lossy encoding.
    pub sharp_yuv: bool,
}

/// A picture whose buffers libwebp frees when it is dropped.
struct Picture(WebPPicture);

impl Drop for Picture {
    fn drop(&mut self) {
        // SAFETY: the picture was initialised by `WebPPicture::new`, so its buffer pointers are
        // either null or owned by libwebp, and it is freed exactly once.
        unsafe { WebPPictureFree(&raw mut self.0) };
    }
}

/// An output buffer libwebp grows while encoding. It is boxed so its address stays fixed while
/// the picture points at it.
struct Output(Box<WebPMemoryWriter>);

impl Drop for Output {
    fn drop(&mut self) {
        // SAFETY: the writer was initialised by `WebPMemoryWriterInit`; clearing frees the memory
        // libwebp allocated for it, once.
        unsafe { WebPMemoryWriterClear(&raw mut *self.0) };
    }
}

/// Encodes RGBA pixels, returning a description of the failure on error.
pub(crate) fn encode_rgba(
    pixels: &[u8],
    width: u32,
    height: u32,
    settings: Settings,
) -> Result<Vec<u8>, &'static str> {
    if width == 0 || height == 0 || width > MAX_SIDE || height > MAX_SIDE {
        return Err("the image is larger than WebP allows");
    }
    let (Ok(c_width), Ok(c_height)) = (c_int::try_from(width), c_int::try_from(height)) else {
        return Err("the image is larger than WebP allows");
    };
    let stride = c_width * 4;
    if Some(pixels.len()) != crate::types::Image::expected_len(width, height) {
        return Err("the pixel buffer does not match the image size");
    }

    let mut config = WebPConfig::new().map_err(|()| "libwebp could not set up the encoder")?;
    config.lossless = c_int::from(settings.lossless);
    config.quality = settings.quality.clamp(0.0, 100.0);
    config.method = c_int::from(settings.method.min(6));
    // Lossless keeps the colours of transparent pixels, like the web app.
    config.exact = c_int::from(settings.lossless);
    config.near_lossless = c_int::from(settings.near_lossless.min(100));
    config.use_sharp_yuv = c_int::from(settings.sharp_yuv);
    // SAFETY: `config` was initialised by `WebPConfig::new` and is only read.
    if unsafe { WebPValidateConfig(&raw const config) } == 0 {
        return Err("libwebp refused the settings");
    }

    let mut picture =
        Picture(WebPPicture::new().map_err(|()| "libwebp could not set up a picture")?);
    // Sharp YUV needs the RGB pixels at encoding time: importing straight to YUV would skip it.
    picture.0.use_argb = c_int::from(settings.lossless || settings.sharp_yuv);
    picture.0.width = c_width;
    picture.0.height = c_height;

    let mut writer = Box::new(MaybeUninit::<WebPMemoryWriter>::zeroed());
    // SAFETY: the writer is a live, zeroed allocation that libwebp initialises in place, after
    // which every field holds a valid value.
    let mut output = Output(unsafe {
        WebPMemoryWriterInit(writer.as_mut_ptr());
        writer.assume_init()
    });
    picture.0.writer = Some(WebPMemoryWrite);
    picture.0.custom_ptr = (&raw mut *output.0).cast::<c_void>();

    // SAFETY: `pixels` holds `stride * height` bytes, checked above, and libwebp copies them into
    // the picture's own buffers before returning.
    if unsafe { WebPPictureImportRGBA(&raw mut picture.0, pixels.as_ptr(), stride) } == 0 {
        return Err("libwebp ran out of memory");
    }
    // SAFETY: the configuration was validated, the picture holds the pixels, and its writer
    // points at `output`, which outlives the call.
    if unsafe { WebPEncode(&raw const config, &raw mut picture.0) } == 0 {
        return Err("libwebp could not encode the image");
    }
    let writer = &*output.0;
    if writer.mem.is_null() || writer.size == 0 {
        return Err("libwebp produced no output");
    }
    // SAFETY: after a successful encode, `mem` points to `size` initialised bytes owned by the
    // writer, which stays alive until `output` is dropped after this copy.
    let bytes = unsafe { std::slice::from_raw_parts(writer.mem, writer.size) }.to_vec();
    Ok(bytes)
}
