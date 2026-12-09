//! HEIC decoding with zune-heic, and the joining of grids whose tiles have transformations.
//!
//! HEIF builds a grid image from the output images of its tiles: each tile with its own clean
//! aperture (`clap`), rotation (`irot`) and mirroring (`imir`) applied, as libheif and the browser
//! engine do. zune-heic 0.5 places each tile at the size of its coded picture instead and ignores
//! the tile's own properties. libheif's encoder pads a tile to the size the HEVC encoder accepts
//! and crops it back with `clap`, so such grids come out shifted, with tiles missing.
//!
//! Those grids are joined here. Each tile is decoded on its own by zune-heic, from a small HEIF
//! file that holds just that tile, so its transformations apply. The tiles are placed at their
//! output size, and the grid's own transformations follow in the order `ipma` lists them. Every
//! other image, grids of plain tiles included, is decoded by zune-heic whole.

use std::collections::{HashMap, HashSet};

use crate::bytes::{be16, be32, u8_at, usize_of};
use crate::decode::{to_rgba, unpremultiply};
use crate::error::CodecError;
use crate::header::is_alpha_auxiliary;
use crate::isobmff::{self, BoxRange};
use crate::types::{Format, Image, Limits};

/// The tiles of a grid at the largest allowed size cut into 256-pixel tiles. A grid with more is
/// refused when it is joined here.
const MAX_GRID_TILES: usize = 4096;

/// The item properties that change an image's pixels.
const TRANSFORMS: [[u8; 4]; 3] = [*b"clap", *b"irot", *b"imir"];

/// The `ftyp` box of the single-image files given to zune-heic: brand `heic`, also `mif1`.
const FTYP: &[u8; 24] = b"\0\0\0\x18ftypheic\0\0\0\0mif1heic";

/// The `infe` payload of their one item: version 2, item 1, unprotected, type `hvc1`, no name.
const INFE: &[u8; 13] = b"\x02\0\0\0\0\x01\0\0hvc1\0";

fn corrupt(detail: &str) -> CodecError {
    CodecError::corrupt(Format::Heic, detail)
}

fn too_large() -> CodecError {
    CodecError::TooLarge("the HEIC image is too large".into())
}

fn unsupported(operation: &'static str) -> CodecError {
    CodecError::Unsupported {
        format: Format::Heic,
        operation,
    }
}

/// Decodes the primary image of a HEIC file, with its transformations and alpha plane applied.
pub(crate) fn decode(bytes: &[u8], limits: &Limits) -> Result<Image, CodecError> {
    if let Some(file) = Joined::find(bytes) {
        return file.decode(limits);
    }
    let (plane, premultiplied) = zune_decode(bytes, limits)?;
    let mut image = plane.into_image()?;
    if premultiplied {
        unpremultiply(&mut image.pixels);
    }
    Ok(image)
}

/// Decodes a whole file with zune-heic, which applies the primary image's transformations and
/// alpha plane. Returns the pixels and whether their colours are premultiplied by alpha.
fn zune_decode(bytes: &[u8], limits: &Limits) -> Result<(Plane, bool), CodecError> {
    use zune_core::bytestream::ZCursor;
    use zune_core::colorspace::ColorSpace;
    use zune_core::options::DecoderOptions;
    let side = usize_of(limits.max_dimension);
    let options = DecoderOptions::default()
        .hvec_set_use_videotoolbox(false)
        .set_max_width(side)
        .set_max_height(side)
        .set_hevc_max_mdat_size(bytes.len());
    let mut decoder = zune_heic::HeifDecoder::new_with_options(ZCursor::new(bytes), options);
    let samples = decoder
        .decode()
        .map_err(|error| CodecError::corrupt(Format::Heic, error))?;
    let missing = || corrupt("the image size is missing");
    let width = decoder.width().ok_or_else(missing)?;
    let height = decoder.height().ok_or_else(missing)?;
    let channels = match decoder.colorspace() {
        Some(ColorSpace::Luma) => 1,
        Some(ColorSpace::LumaA) => 2,
        Some(ColorSpace::RGB) => 3,
        Some(ColorSpace::RGBA) => 4,
        _ => return Err(unsupported("decoding this channel layout")),
    };
    let plane = Plane::new(width, height, channels, samples)?;
    Ok((plane, decoder.is_alpha_premultiplied()))
}

/// What an image item becomes: colour as RGBA, or an alpha plane as one channel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Role {
    Colour,
    Alpha,
}

impl Role {
    fn channels(self) -> usize {
        match self {
            Role::Colour => 4,
            Role::Alpha => 1,
        }
    }
}

/// A file whose primary image, or its alpha plane, is a grid with transformed tiles.
struct Joined<'a> {
    bytes: &'a [u8],
    children: Vec<BoxRange>,
    primary: u32,
    alpha: Option<u32>,
    premultiplied: bool,
}

impl<'a> Joined<'a> {
    /// The file's images when a grid among them has a tile with transformations of its own, and
    /// `None` when zune-heic decodes the file correctly by itself.
    fn find(bytes: &'a [u8]) -> Option<Self> {
        let children = isobmff::meta_children(bytes)?;
        let primary = isobmff::primary_item_id(bytes, &children)?;
        let alpha = alpha_item(bytes, &children, primary);
        let images: HashSet<u32> = std::iter::once(primary).chain(alpha).collect();
        let types = isobmff::item_types(bytes, &children, &images);
        let mut tiles = HashSet::new();
        for image in &images {
            if types.get(image) == Some(b"grid") {
                let grid_tiles = isobmff::references_from(bytes, &children, *b"dimg", *image);
                tiles.extend(grid_tiles);
            }
        }
        let transformed = isobmff::properties_of(bytes, &children, &tiles)
            .values()
            .flatten()
            .any(|property| TRANSFORMS.contains(&property.kind));
        if !transformed {
            return None;
        }
        let mut premultiplied = false;
        isobmff::for_each_reference(bytes, &children, *b"prem", |from, _| {
            premultiplied |= from == primary;
        });
        Some(Self {
            bytes,
            children,
            primary,
            alpha,
            premultiplied,
        })
    }

    fn decode(&self, limits: &Limits) -> Result<Image, CodecError> {
        let colour = self.image(self.primary, Role::Colour, limits)?;
        let alpha = self
            .alpha
            .map(|alpha| self.image(alpha, Role::Alpha, limits))
            .transpose()?;
        let size = (colour.width, colour.height);
        let mut image = colour.into_image()?;
        // As zune-heic does, an alpha plane of another size is left out.
        if let Some(alpha) = alpha.filter(|alpha| (alpha.width, alpha.height) == size) {
            let pixels = image.pixels.as_chunks_mut::<4>().0;
            for (pixel, &value) in pixels.iter_mut().zip(&alpha.samples) {
                pixel[3] = value;
            }
            if self.premultiplied {
                unpremultiply(&mut image.pixels);
            }
        }
        Ok(image)
    }

    /// The output image of item `id`: a coded image, or a grid joined from coded tiles, with the
    /// item's transformations applied.
    fn image(&self, id: u32, role: Role, limits: &Limits) -> Result<Plane, CodecError> {
        let item = HashSet::from([id]);
        let types = isobmff::item_types(self.bytes, &self.children, &item);
        match types.get(&id) {
            Some(b"hvc1") => {
                let properties = isobmff::item_properties(self.bytes, &self.children, id);
                let locations = isobmff::item_locations(self.bytes, &self.children, &item);
                self.coded(id, properties, None, &locations, role, limits)
            }
            Some(b"grid") => self.grid(id, role, limits),
            _ => Err(unsupported("decoding this kind of image item")),
        }
    }

    /// Decodes coded image `id` with zune-heic, from a file that holds only it, so zune-heic
    /// applies the item's own transformations. A tile without codec settings (`hvcC`) takes its
    /// grid's, `settings`, as zune-heic does.
    fn coded(
        &self,
        id: u32,
        mut properties: Vec<BoxRange>,
        settings: Option<BoxRange>,
        locations: &HashMap<u32, Vec<(usize, usize)>>,
        role: Role,
        limits: &Limits,
    ) -> Result<Plane, CodecError> {
        if let Some(settings) = settings
            && !properties.iter().any(|property| property.is(*b"hvcC"))
        {
            properties.push(settings);
        }
        let ranges = locations
            .get(&id)
            .ok_or_else(|| corrupt("the data of an image is missing"))?;
        let file = single_image_file(self.bytes, &properties, ranges)?;
        let (plane, _) = zune_decode(&file, limits)?;
        match role {
            Role::Colour => Ok(Plane::from_image(plane.into_image()?)),
            Role::Alpha if plane.channels == 1 => Ok(plane),
            Role::Alpha => Err(unsupported("decoding an alpha plane coded in colour")),
        }
    }

    /// Joins grid `id` from its tiles' output images, then applies the grid's transformations.
    fn grid(&self, id: u32, role: Role, limits: &Limits) -> Result<Plane, CodecError> {
        let (bytes, children) = (self.bytes, self.children.as_slice());
        let tiles = isobmff::references_from(bytes, children, *b"dimg", id);
        if tiles.len() > MAX_GRID_TILES {
            return Err(CodecError::TooLarge(format!(
                "the HEIC grid has {} tiles; it may have at most {MAX_GRID_TILES}",
                tiles.len()
            )));
        }
        // A tile listed more than once is decoded once and placed at each of its positions.
        let mut unique = Vec::new();
        let mut positions: HashMap<u32, Vec<usize>> = HashMap::new();
        for (index, &tile) in tiles.iter().enumerate() {
            positions
                .entry(tile)
                .or_insert_with(|| {
                    unique.push(tile);
                    Vec::new()
                })
                .push(index);
        }
        let wanted: HashSet<u32> = unique.iter().copied().chain([id]).collect();
        let locations = isobmff::item_locations(bytes, children, &wanted);
        let layout = GridLayout::read(bytes, locations.get(&id).map(Vec::as_slice))?;
        if tiles.len() != layout.rows * layout.columns {
            return Err(corrupt(
                "the grid's tiles do not match its rows and columns",
            ));
        }
        let properties = isobmff::item_properties(bytes, children, id);
        let declared = properties
            .iter()
            .find(|property| property.is(*b"ispe"))
            .and_then(|ispe| ispe_size(bytes, ispe));
        if declared != Some((layout.width, layout.height)) {
            return Err(corrupt("the grid's size does not match its description"));
        }
        crate::check_size(layout.width, layout.height, limits)?;

        let tile_set: HashSet<u32> = unique.iter().copied().collect();
        let types = isobmff::item_types(bytes, children, &tile_set);
        if unique.iter().any(|tile| types.get(tile) != Some(b"hvc1")) {
            return Err(unsupported("decoding a grid of other images"));
        }
        let mut tile_properties = isobmff::properties_of(bytes, children, &tile_set);
        // The tiles' coded pictures and data are bounded before any is decoded or copied.
        let mut coded_pixels: u64 = 0;
        let mut data_length: usize = 0;
        for tile in &unique {
            let (width, height) = tile_properties
                .get(tile)
                .and_then(|found| found.iter().find(|property| property.is(*b"ispe")))
                .and_then(|ispe| ispe_size(bytes, ispe))
                .ok_or_else(|| corrupt("a grid tile has no size"))?;
            coded_pixels = coded_pixels.saturating_add(u64::from(width) * u64::from(height));
            data_length = locations
                .get(tile)
                .into_iter()
                .flatten()
                .fold(data_length, |total, &(_, length)| {
                    total.saturating_add(length)
                });
        }
        if coded_pixels > limits.max_pixels {
            return Err(CodecError::TooLarge(format!(
                "the HEIC grid's tiles have {coded_pixels} pixels; they may have at most {}",
                limits.max_pixels
            )));
        }
        if data_length > bytes.len() {
            return Err(corrupt("the grid's tiles share their data"));
        }

        let settings = properties
            .iter()
            .find(|property| property.is(*b"hvcC"))
            .copied();
        let mut canvas = Plane::blank(
            usize_of(layout.width),
            usize_of(layout.height),
            role.channels(),
        )?;
        let mut tile_size = None;
        for tile in &unique {
            let found = tile_properties.remove(tile).unwrap_or_default();
            let plane = self.coded(*tile, found, settings, &locations, role, limits)?;
            let size = (plane.width, plane.height);
            let covers = size.0.saturating_mul(layout.columns) >= canvas.width
                && size.1.saturating_mul(layout.rows) >= canvas.height;
            match tile_size {
                None if !covers => return Err(corrupt("the grid's tiles do not cover it")),
                None => tile_size = Some(size),
                Some(first) if first != size => {
                    return Err(corrupt("the grid's tiles differ in size"));
                }
                Some(_) => {}
            }
            for &index in positions.get(tile).into_iter().flatten() {
                let left = (index % layout.columns) * size.0;
                let top = (index / layout.columns) * size.1;
                canvas.paste(&plane, left, top);
            }
        }
        transformed(bytes, &properties, canvas)
    }
}

/// The alpha plane of `primary`: an auxiliary image (`auxl`) whose `auxC` marks it as alpha.
fn alpha_item(bytes: &[u8], children: &[BoxRange], primary: u32) -> Option<u32> {
    let mut candidates = Vec::new();
    isobmff::for_each_reference(bytes, children, *b"auxl", |from, to| {
        if to.contains(&primary) {
            candidates.push(from);
        }
    });
    let wanted = candidates.iter().copied().collect();
    let properties = isobmff::properties_of(bytes, children, &wanted);
    candidates.into_iter().find(|candidate| {
        properties.get(candidate).is_some_and(|found| {
            found
                .iter()
                .any(|property| is_alpha_auxiliary(bytes, property))
        })
    })
}

/// The width and height an `ispe` property gives.
fn ispe_size(bytes: &[u8], ispe: &BoxRange) -> Option<(u32, u32)> {
    let payload = ispe.payload(bytes);
    Some((be32(payload, 4)?, be32(payload, 8)?))
}

/// The rows, columns and joined size of a grid, from its `ImageGrid` data.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct GridLayout {
    rows: usize,
    columns: usize,
    width: u32,
    height: u32,
}

impl GridLayout {
    fn read(bytes: &[u8], ranges: Option<&[(usize, usize)]>) -> Result<Self, CodecError> {
        let missing = || corrupt("the grid's description is missing");
        // The description is at most 12 bytes, which may span extents.
        let mut data = Vec::with_capacity(12);
        for &(offset, length) in ranges.ok_or_else(missing)? {
            let take = (12 - data.len()).min(length);
            let end = offset.checked_add(take).ok_or_else(missing)?;
            data.extend_from_slice(bytes.get(offset..end).ok_or_else(missing)?);
            if data.len() == 12 {
                break;
            }
        }
        Self::parse(&data)
    }

    fn parse(data: &[u8]) -> Result<Self, CodecError> {
        let short = || corrupt("the grid's description is cut short");
        let byte = |at: usize| u8_at(data, at).ok_or_else(short);
        if byte(0)? != 0 {
            return Err(unsupported("decoding this version of grid image"));
        }
        let flags = byte(1)?;
        let rows = usize::from(byte(2)?) + 1;
        let columns = usize::from(byte(3)?) + 1;
        let (width, height) = if flags & 1 == 1 {
            (be32(data, 4), be32(data, 8))
        } else {
            (be16(data, 4).map(u32::from), be16(data, 6).map(u32::from))
        };
        Ok(Self {
            rows,
            columns,
            width: width.ok_or_else(short)?,
            height: height.ok_or_else(short)?,
        })
    }
}

/// A HEIF file whose one item, the primary image, is an HEVC-coded image with `properties` and
/// the data at `ranges` of `bytes`.
fn single_image_file(
    bytes: &[u8],
    properties: &[BoxRange],
    ranges: &[(usize, usize)],
) -> Result<Vec<u8>, CodecError> {
    let count =
        u8::try_from(properties.len()).map_err(|_| corrupt("an image has too many properties"))?;
    let mut ipco = Vec::new();
    for property in properties {
        push_box(&mut ipco, property.kind, property.payload(bytes))?;
    }
    // One entry for item 1, its properties in their order; indices above 127 need two bytes.
    let wide = count > 0x7f;
    let mut ipma = vec![0, 0, 0, u8::from(wide), 0, 0, 0, 1, 0, 1, count];
    for index in 1..=count {
        if wide {
            ipma.extend_from_slice(&u16::from(index).to_be_bytes());
        } else {
            ipma.push(index);
        }
    }
    let mut iprp = Vec::new();
    push_box(&mut iprp, *b"ipco", &ipco)?;
    push_box(&mut iprp, *b"ipma", &ipma)?;

    let mut iinf = vec![0, 0, 0, 0, 0, 1];
    push_box(&mut iinf, *b"infe", INFE)?;
    let mut hdlr = vec![0; 8];
    hdlr.extend_from_slice(b"pict");
    hdlr.extend_from_slice(&[0; 13]);
    let total = ranges
        .iter()
        .map(|&(_, length)| length)
        .try_fold(0usize, usize::checked_add);
    let length = total
        .and_then(|total| u32::try_from(total).ok())
        .ok_or_else(too_large)?;
    // Version 0 with 4-byte offsets and lengths: item 1 in one extent, whose offset is set once
    // the size of `meta` is known.
    let mut iloc = vec![0, 0, 0, 0, 0x44, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0];
    iloc.extend_from_slice(&length.to_be_bytes());

    let mut meta = vec![0; 4];
    push_box(&mut meta, *b"hdlr", &hdlr)?;
    push_box(&mut meta, *b"pitm", &[0, 0, 0, 0, 0, 1])?;
    push_box(&mut meta, *b"iinf", &iinf)?;
    let offset_at = meta.len() + 8 + 14;
    push_box(&mut meta, *b"iloc", &iloc)?;
    push_box(&mut meta, *b"iprp", &iprp)?;
    let data_start = FTYP.len() + 8 + meta.len() + 8;
    let data_start = u32::try_from(data_start).map_err(|_| too_large())?;
    meta[offset_at..offset_at + 4].copy_from_slice(&data_start.to_be_bytes());

    let mut file = FTYP.to_vec();
    push_box(&mut file, *b"meta", &meta)?;
    let mdat_size = length.checked_add(8).ok_or_else(too_large)?;
    file.extend_from_slice(&mdat_size.to_be_bytes());
    file.extend_from_slice(b"mdat");
    for &(offset, length) in ranges {
        let data = offset
            .checked_add(length)
            .and_then(|end| bytes.get(offset..end))
            .ok_or_else(|| corrupt("the data of an image is cut short"))?;
        file.extend_from_slice(data);
    }
    Ok(file)
}

/// Appends a box with a 32-bit size.
fn push_box(file: &mut Vec<u8>, kind: [u8; 4], payload: &[u8]) -> Result<(), CodecError> {
    let size = payload
        .len()
        .checked_add(8)
        .and_then(|size| u32::try_from(size).ok())
        .ok_or_else(too_large)?;
    file.extend_from_slice(&size.to_be_bytes());
    file.extend_from_slice(&kind);
    file.extend_from_slice(payload);
    Ok(())
}

/// Applies an item's clean aperture (`clap`), rotation (`irot`) and mirroring (`imir`) to its
/// pixels, in the order the item lists them.
fn transformed(
    bytes: &[u8],
    properties: &[BoxRange],
    mut plane: Plane,
) -> Result<Plane, CodecError> {
    for property in properties {
        let payload = property.payload(bytes);
        plane = match &property.kind {
            b"clap" => {
                let (left, top, width, height) =
                    clean_aperture(payload, plane.width, plane.height)?;
                plane.crop(left, top, width, height)
            }
            b"irot" => {
                let turns = payload
                    .first()
                    .ok_or_else(|| corrupt("the rotation is cut short"))?;
                plane.rotate(turns & 3)
            }
            b"imir" => {
                let axis = payload
                    .first()
                    .ok_or_else(|| corrupt("the mirroring is cut short"))?;
                plane.mirror(axis & 1 == 1)
            }
            _ => plane,
        };
    }
    Ok(plane)
}

/// The part of a `width`×`height` image a clean aperture keeps, as its left, top, width and
/// height. The size is rounded as the header reports it; the position is where libheif puts it,
/// moved inside the image.
fn clean_aperture(
    payload: &[u8],
    width: usize,
    height: usize,
) -> Result<(usize, usize, usize, usize), CodecError> {
    let mut fields = [0; 8];
    for (index, field) in fields.iter_mut().enumerate() {
        let value = be32(payload, index * 4);
        *field = value.ok_or_else(|| corrupt("the clean aperture is cut short"))?;
    }
    let [
        kept_width_n,
        kept_width_d,
        kept_height_n,
        kept_height_d,
        left_n,
        left_d,
        top_n,
        top_d,
    ] = fields;
    if [kept_width_d, kept_height_d, left_d, top_d].contains(&0) {
        return Err(corrupt("the clean aperture divides by zero"));
    }
    let kept_width = usize_of(isobmff::rounded_ratio(kept_width_n, kept_width_d));
    let kept_height = usize_of(isobmff::rounded_ratio(kept_height_n, kept_height_d));
    if kept_width == 0 || kept_height == 0 || kept_width > width || kept_height > height {
        return Err(corrupt("the clean aperture does not fit the image"));
    }
    // The offsets move the centre of the aperture from the centre of the image. libheif rounds
    // the left edge down and the top edge to the nearest pixel.
    let offset = |numerator: u32, denominator: u32| {
        f64::from(numerator.cast_signed()) / f64::from(denominator)
    };
    let left = (offset(left_n, left_d) + (width - kept_width) as f64 / 2.0).floor();
    let top = (offset(top_n, top_d) + (height - kept_height) as f64 / 2.0 + 0.5).floor();
    let inside = |edge: f64, room: usize| edge.clamp(0.0, room as f64) as usize;
    Ok((
        inside(left, width - kept_width),
        inside(top, height - kept_height),
        kept_width,
        kept_height,
    ))
}

/// Pixels of `channels` interleaved bytes each, row by row from the top left.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Plane {
    width: usize,
    height: usize,
    channels: usize,
    samples: Vec<u8>,
}

impl Plane {
    fn new(
        width: usize,
        height: usize,
        channels: usize,
        samples: Vec<u8>,
    ) -> Result<Self, CodecError> {
        let expected = width
            .checked_mul(height)
            .and_then(|pixels| pixels.checked_mul(channels));
        if expected != Some(samples.len()) {
            return Err(corrupt("the decoder returned too few pixels"));
        }
        Ok(Self {
            width,
            height,
            channels,
            samples,
        })
    }

    fn blank(width: usize, height: usize, channels: usize) -> Result<Self, CodecError> {
        let length = width
            .checked_mul(height)
            .and_then(|pixels| pixels.checked_mul(channels))
            .ok_or_else(too_large)?;
        Ok(Self {
            width,
            height,
            channels,
            samples: vec![0; length],
        })
    }

    fn from_image(image: Image) -> Self {
        Self {
            width: usize_of(image.width),
            height: usize_of(image.height),
            channels: 4,
            samples: image.pixels,
        }
    }

    fn into_image(self) -> Result<Image, CodecError> {
        let width = u32::try_from(self.width).map_err(|_| too_large())?;
        let height = u32::try_from(self.height).map_err(|_| too_large())?;
        to_rgba(Format::Heic, width, height, self.samples, self.channels)
    }

    /// Copies `tile`, which has as many channels, with its top left corner at (`left`, `top`),
    /// cut off at the edges.
    fn paste(&mut self, tile: &Plane, left: usize, top: usize) {
        if left >= self.width || top >= self.height {
            return;
        }
        let row = tile.width.min(self.width - left) * self.channels;
        for y in 0..tile.height.min(self.height - top) {
            let from = y * tile.width * tile.channels;
            let to = ((top + y) * self.width + left) * self.channels;
            self.samples[to..to + row].copy_from_slice(&tile.samples[from..from + row]);
        }
    }

    /// The `width`×`height` part whose top left corner is at (`left`, `top`), which fits inside.
    fn crop(&self, left: usize, top: usize, width: usize, height: usize) -> Plane {
        let row = width * self.channels;
        let mut samples = Vec::with_capacity(row * height);
        for y in top..top + height {
            let start = (y * self.width + left) * self.channels;
            samples.extend_from_slice(&self.samples[start..start + row]);
        }
        Plane {
            width,
            height,
            channels: self.channels,
            samples,
        }
    }

    /// Turned a quarter anticlockwise `turns` times, as `irot` turns an image.
    fn rotate(self, turns: u8) -> Plane {
        let turns = turns & 3;
        if turns == 0 {
            return self;
        }
        let (width, height, channels) = (self.width, self.height, self.channels);
        let (out_width, out_height) = if turns == 2 {
            (width, height)
        } else {
            (height, width)
        };
        let mut samples = vec![0; self.samples.len()];
        for y in 0..out_height {
            for x in 0..out_width {
                let (source_x, source_y) = match turns {
                    1 => (width - 1 - y, x),
                    2 => (width - 1 - x, height - 1 - y),
                    _ => (y, height - 1 - x),
                };
                let from = (source_y * width + source_x) * channels;
                let to = (y * out_width + x) * channels;
                samples[to..to + channels].copy_from_slice(&self.samples[from..from + channels]);
            }
        }
        Plane {
            width: out_width,
            height: out_height,
            channels,
            samples,
        }
    }

    /// Mirrored left to right (`imir` axis 1) or top to bottom (axis 0), as libheif reads the
    /// axis.
    fn mirror(mut self, left_right: bool) -> Plane {
        let row = self.width * self.channels;
        if row == 0 {
            return self;
        }
        if left_right {
            for line in self.samples.chunks_exact_mut(row) {
                for x in 0..self.width / 2 {
                    let (a, b) = (x * self.channels, (self.width - 1 - x) * self.channels);
                    for channel in 0..self.channels {
                        line.swap(a + channel, b + channel);
                    }
                }
            }
        } else {
            for y in 0..self.height / 2 {
                let (upper, lower) = self.samples.split_at_mut((self.height - 1 - y) * row);
                upper[y * row..(y + 1) * row].swap_with_slice(&mut lower[..row]);
            }
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 3×2 plane of one channel numbered 1 to 6: rows [1 2 3] [4 5 6].
    fn numbered() -> Plane {
        Plane::new(3, 2, 1, (1..=6).collect()).expect("plane")
    }

    /// A `clap` payload of eight 32-bit fields.
    fn clap(fields: [i32; 8]) -> Vec<u8> {
        fields
            .iter()
            .flat_map(|field| field.to_be_bytes())
            .collect()
    }

    #[test]
    fn quarter_turns_go_anticlockwise() {
        let once = numbered().rotate(1);
        assert_eq!((once.width, once.height), (2, 3));
        assert_eq!(once.samples, [3, 6, 2, 5, 1, 4]);
        assert_eq!(numbered().rotate(2).samples, [6, 5, 4, 3, 2, 1]);
        assert_eq!(numbered().rotate(3).samples, [4, 1, 5, 2, 6, 3]);
        assert_eq!(numbered().rotate(4), numbered());
    }

    #[test]
    fn mirroring_reads_the_axis_as_libheif_does() {
        assert_eq!(numbered().mirror(true).samples, [3, 2, 1, 6, 5, 4]);
        assert_eq!(numbered().mirror(false).samples, [4, 5, 6, 1, 2, 3]);
        let pixels = Plane::new(2, 1, 2, vec![1, 2, 3, 4]).expect("plane");
        assert_eq!(pixels.mirror(true).samples, [3, 4, 1, 2]);
    }

    #[test]
    fn clean_apertures_keep_the_part_libheif_keeps() {
        // What libheif writes for an image padded from 301×203 to 302×204.
        let padded = clap([301, 1, 203, 1, -1, 2, -1, 2]);
        assert_eq!(clean_aperture(&padded, 302, 204), Ok((0, 0, 301, 203)));
        let centred = clap([100, 1, 50, 1, 0, 1, 0, 1]);
        assert_eq!(clean_aperture(&centred, 200, 100), Ok((50, 25, 100, 50)));
        // An offset past the edge is moved back inside.
        let shifted = clap([100, 1, 50, 1, 500, 1, -500, 1]);
        assert_eq!(clean_aperture(&shifted, 200, 100), Ok((100, 0, 100, 50)));
        for invalid in [
            clap([400, 1, 50, 1, 0, 1, 0, 1]),
            clap([100, 1, 50, 0, 0, 1, 0, 1]),
            clap([0, 1, 50, 1, 0, 1, 0, 1]),
        ] {
            assert!(matches!(
                clean_aperture(&invalid, 200, 100),
                Err(CodecError::Corrupt(_))
            ));
        }
        assert!(clean_aperture(&padded[..28], 302, 204).is_err());
    }

    #[test]
    fn transformations_apply_in_the_order_listed() {
        // Keep the top left 2×2, then turn a quarter anticlockwise.
        let mut bytes = Vec::new();
        push_box(&mut bytes, *b"clap", &clap([2, 1, 2, 1, -1, 2, -1, 2])).expect("clap");
        push_box(&mut bytes, *b"irot", &[1]).expect("irot");
        let properties = isobmff::child_boxes(&bytes, 0, bytes.len());
        let cropped_then_turned = transformed(&bytes, &properties, numbered()).expect("pixels");
        assert_eq!(
            (cropped_then_turned.width, cropped_then_turned.height),
            (2, 2)
        );
        assert_eq!(cropped_then_turned.samples, [2, 5, 1, 4]);
        // Turned first, the image is 2×3 and the same aperture keeps its top two rows.
        let reversed = [properties[1], properties[0]];
        let turned_then_cropped = transformed(&bytes, &reversed, numbered()).expect("pixels");
        assert_eq!(turned_then_cropped.samples, [3, 6, 2, 5]);
    }

    #[test]
    fn tiles_are_pasted_and_cut_at_the_edges() {
        let mut canvas = Plane::blank(3, 3, 1).expect("canvas");
        let tile = Plane::new(2, 2, 1, vec![1, 2, 3, 4]).expect("tile");
        canvas.paste(&tile, 0, 0);
        canvas.paste(&tile, 2, 2);
        canvas.paste(&tile, 3, 0);
        assert_eq!(canvas.samples, [1, 2, 0, 3, 4, 0, 0, 0, 1]);
    }

    #[test]
    fn grid_descriptions_are_read_in_both_sizes() {
        let small = GridLayout::parse(&[0, 0, 1, 2, 0, 96, 0, 64]);
        let expected = GridLayout {
            rows: 2,
            columns: 3,
            width: 96,
            height: 64,
        };
        assert_eq!(small, Ok(expected));
        let large = GridLayout::parse(&[0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 2]);
        assert_eq!(
            large.map(|layout| (layout.width, layout.height)),
            Ok((65_536, 2))
        );
        assert!(matches!(
            GridLayout::parse(&[0, 0, 1, 2, 0, 96]),
            Err(CodecError::Corrupt(_))
        ));
        assert!(matches!(
            GridLayout::parse(&[1, 0, 0, 0, 0, 1, 0, 1]),
            Err(CodecError::Unsupported { .. })
        ));
    }

    #[test]
    fn only_grids_with_transformed_tiles_are_joined_here() {
        let grid = include_bytes!("../tests/fixtures/grid.heic");
        let joined = Joined::find(grid).expect("the grid's tiles have a clean aperture");
        assert_eq!((joined.primary, joined.alpha), (1, None));
        for single in [
            include_bytes!("../tests/fixtures/photo.heic").as_slice(),
            include_bytes!("../tests/fixtures/oriented.heic").as_slice(),
            include_bytes!("../tests/fixtures/alpha.heic").as_slice(),
        ] {
            assert!(Joined::find(single).is_none());
        }
    }

    #[test]
    fn a_tile_decodes_on_its_own_with_its_clean_aperture() {
        let bytes = include_bytes!("../tests/fixtures/grid.heic");
        let joined = Joined::find(bytes).expect("joined");
        // Tile 2 is the top left of the stored image: red, coded at 64×64 and cropped to 32×32.
        let tile = joined
            .image(2, Role::Colour, &Limits::default())
            .expect("tile");
        assert_eq!((tile.width, tile.height, tile.channels), (32, 32, 4));
        let pixel = &tile.samples[..4];
        assert!(
            pixel[0] > 200 && pixel[1] < 60 && pixel[2] < 60,
            "{pixel:?}"
        );
        assert_eq!(pixel[3], 255);
    }
}
