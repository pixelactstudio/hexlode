# Changelog

## [0.2.1](https://github.com/pixelactstudio/hexlode/compare/hexlode-cli-v0.2.0...hexlode-cli-v0.2.1) (2026-12-28)


### Bug Fixes

* keep only the picture when stripping metadata and follow every native setting ([#88](https://github.com/pixelactstudio/hexlode/issues/88)) ([8bc4f1c](https://github.com/pixelactstudio/hexlode/commit/8bc4f1c8124d44c177daf9c3f1c7b66780fff6c9))

## [0.2.0](https://github.com/pixelactstudio/hexlode/compare/hexlode-cli-v0.1.1...hexlode-cli-v0.2.0) (2026-12-27)


### Features

* plain JSON pipelines checked before they ship, guides of their own, and docs with diagrams ([#87](https://github.com/pixelactstudio/hexlode/issues/87)) ([798949e](https://github.com/pixelactstudio/hexlode/commit/798949eb9d950bccf77dc5a243e3cea883c8f786))

## [0.1.1](https://github.com/pixelactstudio/hexlode/compare/hexlode-cli-v0.1.0...hexlode-cli-v0.1.1) (2026-12-26)


### Bug Fixes

* **engine:** report a damaged AVIF instead of aborting the whole run ([#81](https://github.com/pixelactstudio/hexlode/issues/81)) ([cdabed5](https://github.com/pixelactstudio/hexlode/commit/cdabed5bd6f4f7d975084ace826ebf6ec3218fa3))
* never replace files in output folders, add dropped folders and report codec load failures ([#80](https://github.com/pixelactstudio/hexlode/issues/80)) ([3987163](https://github.com/pixelactstudio/hexlode/commit/39871631880918500bcdc7bcd01886be0338133f))

## 0.1.0 (2026-12-22)


### ⚠ BREAKING CHANGES

* pipeline files no longer carry custom nodes. A requires key is ignored, and a node type starting custom: is an unknown node. The hexlode command drops --custom-node and --hub.

### Features

* Hexlode version 4, the image platform ([#46](https://github.com/pixelactstudio/hexlode/issues/46)) ([660aac2](https://github.com/pixelactstudio/hexlode/commit/660aac23b6f3edd59855d08107dd081696b8f4bb))


### Bug Fixes

* make releases, dependencies and large JPEG XL images work ([#62](https://github.com/pixelactstudio/hexlode/issues/62)) ([d632330](https://github.com/pixelactstudio/hexlode/commit/d632330ce18db7d78a9dadaf1208404c311e05e7))


### Code Refactoring

* remove the Hub, accounts, server runs and custom nodes ([#55](https://github.com/pixelactstudio/hexlode/issues/55)) ([728fd67](https://github.com/pixelactstudio/hexlode/commit/728fd67ddd8e87c8ae21cbc16b2c5e24f468ec77))
