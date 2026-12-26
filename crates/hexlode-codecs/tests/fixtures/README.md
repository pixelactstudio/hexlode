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

`tiny.avif` is a 16 by 16 AVIF from [avif-decode](https://github.com/kornelski/avif-decode)'s tests,
under its BSD-3-Clause licence, below. Flipping the low bit of byte 280 damages its only frame.

> Copyright 2021 Kornel Lesiński
>
> Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:
>
> 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
>
> 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
>
> 3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
