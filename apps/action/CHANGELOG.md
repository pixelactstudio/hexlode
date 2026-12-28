# Changelog

## [1.1.1](https://github.com/pixelactstudio/hexlode/compare/action-v1.1.0...action-v1.1.1) (2026-12-28)


### Bug Fixes

* **action:** install hexlode 0.2.1 by default ([#103](https://github.com/pixelactstudio/hexlode/issues/103)) ([ecd8d49](https://github.com/pixelactstudio/hexlode/commit/ecd8d496c6bedd853d74e8840a97ec20c12aae2d))

## [1.1.0](https://github.com/pixelactstudio/hexlode/compare/action-v1.0.1...action-v1.1.0) (2026-12-27)


### Features

* plain JSON pipelines checked before they ship, guides of their own, and docs with diagrams ([#87](https://github.com/pixelactstudio/hexlode/issues/87)) ([798949e](https://github.com/pixelactstudio/hexlode/commit/798949eb9d950bccf77dc5a243e3cea883c8f786))

## [1.0.1](https://github.com/pixelactstudio/hexlode/compare/action-v1.0.0...action-v1.0.1) (2026-12-26)


### Bug Fixes

* **action:** install hexlode 0.1.1 by default ([#83](https://github.com/pixelactstudio/hexlode/issues/83)) ([33283ee](https://github.com/pixelactstudio/hexlode/commit/33283ee1b56170d90beba635ab312a847e8adb5d))

## 1.0.0 (2026-12-22)


### ⚠ BREAKING CHANGES

* pipeline files no longer carry custom nodes. A requires key is ignored, and a node type starting custom: is an unknown node. The hexlode command drops --custom-node and --hub.

### Features

* Hexlode version 4, the image platform ([#46](https://github.com/pixelactstudio/hexlode/issues/46)) ([660aac2](https://github.com/pixelactstudio/hexlode/commit/660aac23b6f3edd59855d08107dd081696b8f4bb))


### Code Refactoring

* remove the Hub, accounts, server runs and custom nodes ([#55](https://github.com/pixelactstudio/hexlode/issues/55)) ([728fd67](https://github.com/pixelactstudio/hexlode/commit/728fd67ddd8e87c8ae21cbc16b2c5e24f468ec77))
