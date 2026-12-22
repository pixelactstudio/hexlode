# Changelog

## 0.1.0 (2026-12-22)


### ⚠ BREAKING CHANGES

* pipeline files no longer carry custom nodes. A requires key is ignored, and a node type starting custom: is an unknown node. The hexlode command drops --custom-node and --hub.

### Features

* Hexlode version 4, the image platform ([#46](https://github.com/pixelactstudio/hexlode/issues/46)) ([660aac2](https://github.com/pixelactstudio/hexlode/commit/660aac23b6f3edd59855d08107dd081696b8f4bb))
* **sdk:** turn Drop into the SDK, with runPipeline and pinned settings ([#63](https://github.com/pixelactstudio/hexlode/issues/63)) ([da6bf77](https://github.com/pixelactstudio/hexlode/commit/da6bf77e9b7da0616c41af0fb349529fc56a3d34))


### Code Refactoring

* remove the Hub, accounts, server runs and custom nodes ([#55](https://github.com/pixelactstudio/hexlode/issues/55)) ([728fd67](https://github.com/pixelactstudio/hexlode/commit/728fd67ddd8e87c8ae21cbc16b2c5e24f468ec77))
