# Image fixtures

Every file here is made by `scripts/generate-fixtures.mjs` and belongs to Hexlode, under the
repository's licence. The script describes each picture and builds its EXIF by hand.

The HEIC files (`photo`, `oriented`, `grid`, `alpha` and `malformed.heic`) are encoded by libheif's
`heif-enc` with x265, laid out as phone cameras write photos: EXIF in its own item, a rotation in
`irot` beside an EXIF orientation of 6, and `grid.heic` cut into tiles with a thumbnail and a
Display P3 colour profile. That profile is `DisplayP3-v4.icc` from
[Compact-ICC-Profiles](https://github.com/saucecontrol/Compact-ICC-Profiles), dedicated to the
public domain under CC0 1.0.

Three files are not made by the script.

`cmyk.jpg` and `ycck.jpg` are 60 by 44 JPEGs with four components, written byte by byte: baseline,
no subsampling, every quantiser 1 and only the average of each 8 by 8 block, with an Adobe marker of
transform 0 (CMYK) or 2 (YCCK, as Photoshop writes). Split at x 32 and y 24, the quarters are cyan,
magenta, yellow and, at the bottom right, navy made with half black. Both store the inks inverted, as
Adobe does; `ycck.jpg` stores the first three as YCbCr.

`animated.webp` has a 64 by 48 canvas and two frames: `photo.webp` at 16, 16, then `alpha.webp` at
0, 0.
