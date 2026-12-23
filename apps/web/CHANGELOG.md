# Changelog

## [0.6.0](https://github.com/pixelactstudio/hexlode/compare/v0.5.0...v0.6.0) (2026-12-23)


### Features

* **web:** show live previews on tool pages and polish the Studio ([#70](https://github.com/pixelactstudio/hexlode/issues/70)) ([1197a34](https://github.com/pixelactstudio/hexlode/commit/1197a345f9fd9c7cc7e6be40b93ba114015b2ccd))

## [0.5.0](https://github.com/pixelactstudio/hexlode/compare/v0.4.0...v0.5.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* pipeline files no longer carry custom nodes. A requires key is ignored, and a node type starting custom: is an unknown node. The hexlode command drops --custom-node and --hub.

### Features

* Hexlode version 4, the image platform ([#46](https://github.com/pixelactstudio/hexlode/issues/46)) ([660aac2](https://github.com/pixelactstudio/hexlode/commit/660aac23b6f3edd59855d08107dd081696b8f4bb))
* **sdk:** turn Drop into the SDK, with runPipeline and pinned settings ([#63](https://github.com/pixelactstudio/hexlode/issues/63)) ([da6bf77](https://github.com/pixelactstudio/hexlode/commit/da6bf77e9b7da0616c41af0fb349529fc56a3d34))
* **web:** redesign the home page, the tool pages and the Studio ([#65](https://github.com/pixelactstudio/hexlode/issues/65)) ([162536a](https://github.com/pixelactstudio/hexlode/commit/162536a700fc0a95a7753d0aa974b9da8654b38b))


### Bug Fixes

* make releases, dependencies and large JPEG XL images work ([#62](https://github.com/pixelactstudio/hexlode/issues/62)) ([d632330](https://github.com/pixelactstudio/hexlode/commit/d632330ce18db7d78a9dadaf1208404c311e05e7))


### Code Refactoring

* remove the Hub, accounts, server runs and custom nodes ([#55](https://github.com/pixelactstudio/hexlode/issues/55)) ([728fd67](https://github.com/pixelactstudio/hexlode/commit/728fd67ddd8e87c8ae21cbc16b2c5e24f468ec77))

## [0.4.0](https://github.com/pixelactstudio/hexlode/compare/v0.3.0...v0.4.0) (2026-11-09)


### Features

* add pipeline links, ready-made tools, offline use, HEIC input and background removal ([#38](https://github.com/pixelactstudio/hexlode/issues/38)) ([8d41805](https://github.com/pixelactstudio/hexlode/commit/8d4180557b0da25503f101013adb85293d06b54b))

## [0.3.0](https://github.com/pixelactstudio/hexlode/compare/v0.2.0...v0.3.0) (2026-11-03)


### Features

* add node batches 2 and 3 with their templates ([#32](https://github.com/pixelactstudio/hexlode/issues/32)) ([4712041](https://github.com/pixelactstudio/hexlode/commit/47120413dd8f8b1691e34bd454e33e3769868008))


### Bug Fixes

* **deps:** update packages with high and critical advisories ([#34](https://github.com/pixelactstudio/hexlode/issues/34)) ([b90913f](https://github.com/pixelactstudio/hexlode/commit/b90913f70aae14d0437e22b87ff0780c2b695092))

## [0.2.0](https://github.com/pixelactstudio/hexlode/compare/v0.1.1...v0.2.0) (2026-10-04)


### Features

* **seo:** add search metadata, share cards and privacy page ([#22](https://github.com/pixelactstudio/hexlode/issues/22)) ([26be599](https://github.com/pixelactstudio/hexlode/commit/26be599b216be03073414e4953227df54715b877))

## [0.1.1](https://github.com/pixelactstudio/hexlode/compare/v0.1.0...v0.1.1) (2026-09-29)


### Features

* **home:** refine landing animations and server report privacy ([#19](https://github.com/pixelactstudio/hexlode/issues/19)) ([453ddce](https://github.com/pixelactstudio/hexlode/commit/453ddceaa0a40dba31a9ad2c7bb0ed26397d1652))


### Miscellaneous Chores

* release 0.1.1 ([#21](https://github.com/pixelactstudio/hexlode/issues/21)) ([4752e4b](https://github.com/pixelactstudio/hexlode/commit/4752e4b4ee290ab91538a108d8e48a4dd54b73b0))

## 0.1.0 (2026-09-28)


### Features

* automate releases, expand observability and refine home experience ([#13](https://github.com/pixelactstudio/hexlode/issues/13)) ([d1d0d28](https://github.com/pixelactstudio/hexlode/commit/d1d0d28ca0eb26af26c036dff8fadc4f789395ec))
* deploy main to staging and tag reports with their environment ([#16](https://github.com/pixelactstudio/hexlode/issues/16)) ([c492b4d](https://github.com/pixelactstudio/hexlode/commit/c492b4d724deca007ae6b9611188e8aa8b5e65d2))
