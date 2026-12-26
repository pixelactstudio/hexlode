# Changelog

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
