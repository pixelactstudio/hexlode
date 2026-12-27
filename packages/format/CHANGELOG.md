# Changelog

## [0.3.0](https://github.com/pixelactstudio/hexlode/compare/format-v0.2.0...format-v0.3.0) (2026-12-27)


### Features

* plain JSON pipelines checked before they ship, guides of their own, and docs with diagrams ([#87](https://github.com/pixelactstudio/hexlode/issues/87)) ([798949e](https://github.com/pixelactstudio/hexlode/commit/798949eb9d950bccf77dc5a243e3cea883c8f786))

## [0.2.0](https://github.com/pixelactstudio/hexlode/compare/format-v0.1.0...format-v0.2.0) (2026-12-26)


### Features

* **sdk:** take pipelines as files, data or codes, allow full restyling, and add docs and guides ([#74](https://github.com/pixelactstudio/hexlode/issues/74)) ([3e37a13](https://github.com/pixelactstudio/hexlode/commit/3e37a13ffe0bf47236195685192515f5de04e2c0))


### Bug Fixes

* keep colours apart in Deduplicate, delete duplicated nodes, encode snippet paths ([#77](https://github.com/pixelactstudio/hexlode/issues/77)) ([47ca2b9](https://github.com/pixelactstudio/hexlode/commit/47ca2b9403d9cd9d6df2f3440625b17ce128b731))

## 0.1.0 (2026-12-22)


### ⚠ BREAKING CHANGES

* pipeline files no longer carry custom nodes. A requires key is ignored, and a node type starting custom: is an unknown node. The hexlode command drops --custom-node and --hub.

### Features

* Hexlode version 4, the image platform ([#46](https://github.com/pixelactstudio/hexlode/issues/46)) ([660aac2](https://github.com/pixelactstudio/hexlode/commit/660aac23b6f3edd59855d08107dd081696b8f4bb))
* **sdk:** turn Drop into the SDK, with runPipeline and pinned settings ([#63](https://github.com/pixelactstudio/hexlode/issues/63)) ([da6bf77](https://github.com/pixelactstudio/hexlode/commit/da6bf77e9b7da0616c41af0fb349529fc56a3d34))


### Code Refactoring

* remove the Hub, accounts, server runs and custom nodes ([#55](https://github.com/pixelactstudio/hexlode/issues/55)) ([728fd67](https://github.com/pixelactstudio/hexlode/commit/728fd67ddd8e87c8ae21cbc16b2c5e24f468ec77))
