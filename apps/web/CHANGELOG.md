# Changelog

## [0.9.0](https://github.com/pixelactstudio/hexlode/compare/v0.8.1...v0.9.0) (2026-12-28)


### Features

* **web:** take problem reports by email ([#104](https://github.com/pixelactstudio/hexlode/issues/104)) ([24413dd](https://github.com/pixelactstudio/hexlode/commit/24413dd0136ef9fb29fcc174f07ed127c54ff457))

## [0.8.1](https://github.com/pixelactstudio/hexlode/compare/v0.8.0...v0.8.1) (2026-12-28)


### Bug Fixes

* **deps:** update patch updates ([#90](https://github.com/pixelactstudio/hexlode/issues/90)) ([db0042e](https://github.com/pixelactstudio/hexlode/commit/db0042e5191cb6d956de1eabc49a632a24217eea))

## [0.8.0](https://github.com/pixelactstudio/hexlode/compare/v0.7.0...v0.8.0) (2026-12-28)


### Features

* **web:** give every page one width and guides proper cards ([#96](https://github.com/pixelactstudio/hexlode/issues/96)) ([3024e12](https://github.com/pixelactstudio/hexlode/commit/3024e125d455d4568c0235c5a4eba32dd6f097ad))
* **web:** say what the tools cost, link their guides and explain refused images ([#99](https://github.com/pixelactstudio/hexlode/issues/99)) ([3769dc4](https://github.com/pixelactstudio/hexlode/commit/3769dc4572fb7ddc49c2ab558189f4662df83653))


### Bug Fixes

* keep only the picture when stripping metadata and follow every native setting ([#88](https://github.com/pixelactstudio/hexlode/issues/88)) ([8bc4f1c](https://github.com/pixelactstudio/hexlode/commit/8bc4f1c8124d44c177daf9c3f1c7b66780fff6c9))

## [0.7.0](https://github.com/pixelactstudio/hexlode/compare/v0.6.0...v0.7.0) (2026-12-27)


### Features

* plain JSON pipelines checked before they ship, guides of their own, and docs with diagrams ([#87](https://github.com/pixelactstudio/hexlode/issues/87)) ([798949e](https://github.com/pixelactstudio/hexlode/commit/798949eb9d950bccf77dc5a243e3cea883c8f786))
* **web:** rebuild the docs with Fumadocs and add a full top bar and footer ([#85](https://github.com/pixelactstudio/hexlode/issues/85)) ([8e9ad39](https://github.com/pixelactstudio/hexlode/commit/8e9ad394289edbcb4a4ca8626593b4d6a5661124))

## [0.6.0](https://github.com/pixelactstudio/hexlode/compare/v0.5.0...v0.6.0) (2026-12-26)


### ⚠ BREAKING CHANGES

* **web:** the Docker image takes its settings as build arguments instead of runtime environment variables, and /api/health is replaced by /version.json.

### Features

* **sdk:** take pipelines as files, data or codes, allow full restyling, and add docs and guides ([#74](https://github.com/pixelactstudio/hexlode/issues/74)) ([3e37a13](https://github.com/pixelactstudio/hexlode/commit/3e37a13ffe0bf47236195685192515f5de04e2c0))
* **web:** build the website as a static site for Cloudflare Pages ([#73](https://github.com/pixelactstudio/hexlode/issues/73)) ([425f68e](https://github.com/pixelactstudio/hexlode/commit/425f68ece2fcf32caff242660411c24df66794cd))
* **web:** show live previews on tool pages and polish the Studio ([#70](https://github.com/pixelactstudio/hexlode/issues/70)) ([1197a34](https://github.com/pixelactstudio/hexlode/commit/1197a345f9fd9c7cc7e6be40b93ba114015b2ccd))


### Bug Fixes

* keep colours apart in Deduplicate, delete duplicated nodes, encode snippet paths ([#77](https://github.com/pixelactstudio/hexlode/issues/77)) ([47ca2b9](https://github.com/pixelactstudio/hexlode/commit/47ca2b9403d9cd9d6df2f3440625b17ce128b731))
* never replace files in output folders, add dropped folders and report codec load failures ([#80](https://github.com/pixelactstudio/hexlode/issues/80)) ([3987163](https://github.com/pixelactstudio/hexlode/commit/39871631880918500bcdc7bcd01886be0338133f))
* open CMYK and animated images, refuse cut-off JPEGs and protect saved pipelines and Autopilot files ([#79](https://github.com/pixelactstudio/hexlode/issues/79)) ([e56fda9](https://github.com/pixelactstudio/hexlode/commit/e56fda924cba4bf50ce50936eb81043ccfd3b716))
* upright and opaque re-encodes, skipped bad inputs and clearer run states ([#76](https://github.com/pixelactstudio/hexlode/issues/76)) ([2b50064](https://github.com/pixelactstudio/hexlode/commit/2b5006411aba2cc33e2369491ed9de55f5bf1890))
* **web:** keep images chosen or dropped before a tool page is ready ([#75](https://github.com/pixelactstudio/hexlode/issues/75)) ([0cd9254](https://github.com/pixelactstudio/hexlode/commit/0cd925451b203316098eeb2bba6824b6d40d5d42))
* **web:** take Alpine's security fixes into the self-host image ([#82](https://github.com/pixelactstudio/hexlode/issues/82)) ([6d5f7ef](https://github.com/pixelactstudio/hexlode/commit/6d5f7efc74e09ce7acfe0bed6c98dccc228f6158))
* work with storage blocked, show run warnings on tool pages and fix snippet names ([#78](https://github.com/pixelactstudio/hexlode/issues/78)) ([dc7e6f8](https://github.com/pixelactstudio/hexlode/commit/dc7e6f877aa68d101f7af4e7e062eeb8a8650afd))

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
