# The pictures in the docs and guides

The pictures in `apps/web/public/examples/` are real results of `hexlode` 0.1.1 on public-domain
photos. NASA's [media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) allow
their use with credit, and must not suggest that NASA endorses Hexlode.

| Photo       | Source                                                                                | By                 |
| ----------- | ------------------------------------------------------------------------------------- | ------------------ |
| `osprey`    | images.nasa.gov, `KSC-20190925-PH-GEB01_0006`                                         | NASA/Glenn Benson  |
| `anhinga`   | images.nasa.gov, `KSC-20190925-PH-GEB01_0009`                                         | NASA/Glenn Benson  |
| `egret`     | images.nasa.gov, `KSC-20190925-PH-GEB01_0013`                                         | NASA/Glenn Benson  |
| `eagle`     | images.nasa.gov, `KSC-20260313-PH-JBS01_0207`                                         | NASA/Ben Smegelsky |
| `launch`    | images.nasa.gov, `KSC-20250115-PH-CSH01_0001`                                         | NASA/Cory S Huston |
| `mountains` | images.nasa.gov, `GSFC_20171208_Archive_e000122`, with its GPS position kept          | NASA               |
| `peaks`     | images.nasa.gov, `GSFC_20171208_Archive_e001911`                                      | NASA               |
| `teapot`    | [The Met, object 687439](https://www.metmuseum.org/art/collection/search/687439), CC0 | The Met            |

`pixel-art` was drawn for Hexlode.

- `<photo>-wide`: Crop to 16:9, Resize to 1280, Strip metadata, WebP at 78. They are the guides'
  covers.
- The node examples start from the osprey, cropped to 3:2 and resized to 720 pixels. The captions in
  `docs/content/nodes/` give the settings that differ from the defaults.
- `sample.jpg` is the original `mountains`, and `sample-web.webp` is the Web photos example's result.

## The figures

All were measured on 27 December 2026 with `hexlode` 0.1.1 on a six-core AMD Ryzen 5 3500.

- **28.6 MB to 549 KB in 0.7 seconds:** the first six photos and the teapot, without `peaks`, through
  Resize to 1600, Strip metadata and Convert to WebP.
- **Formats at equal quality:** four photos at 1600 pixels without metadata. SSIM on brightness in
  8 × 8 blocks, 4 pixels apart. For each format, the lowest quality that scored at least as well as
  JPEG at 82.
- **200 KB:** Compress to size with JPEG, with and without Resize to 2000 before it.
- **Responsive widths:** the osprey through Responsive set, with and without Strip metadata.
- **Browser support:** the usage figures in caniuse's data of 17 December 2026.
