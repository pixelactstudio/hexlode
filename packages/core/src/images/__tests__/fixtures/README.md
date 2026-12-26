# Image fixtures

Every file here is made by `scripts/generate-fixtures.mjs` and belongs to Hexlode, under the
repository's licence. The script describes each picture and builds its EXIF by hand.

The HEIC files (`photo`, `oriented`, `grid`, `alpha` and `malformed.heic`) are encoded by libheif's
`heif-enc` with x265, laid out as phone cameras write photos: EXIF in its own item, a rotation in
`irot` beside an EXIF orientation of 6, and `grid.heic` cut into tiles with a thumbnail and a
Display P3 colour profile. That profile is `DisplayP3-v4.icc` from
[Compact-ICC-Profiles](https://github.com/saucecontrol/Compact-ICC-Profiles), dedicated to the
public domain under CC0 1.0.

Two files are not made by the script. `cmyk.jpg` is a 64 by 64 flat cyan CMYK JPEG with an Adobe
marker, written byte by byte. `animated.webp` has a 64 by 48 canvas and two frames: `photo.webp` at
16, 16, then `alpha.webp` at 0, 0.
