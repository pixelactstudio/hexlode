/**
 * The Vite plugin that names the engine's build in step cache keys. The step cache outlives app
 * updates in OPFS, so every key includes the app version and the versions of the codecs that
 * made the result: a fixed node or an upgraded codec misses the cache instead of returning
 * stale output. Used by the app build and the test runner.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite-plus'

/** Packages whose code decides what the engine writes, besides Hexlode itself. */
const CODEC_PACKAGE = /^(@jsquash\/|libheif-js$)/

function versionOf(directory: string) {
  return (JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as { version: string })
    .version
}

/** `hexlode@<version>` followed by each installed codec package and its version. */
export function engineBuildId(root = process.cwd()) {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    version: string
    dependencies?: Record<string, string>
  }
  const codecs = Object.keys(manifest.dependencies ?? {})
    .filter((name) => CODEC_PACKAGE.test(name))
    .sort()
    .map((name) => `${name}@${versionOf(join(root, 'node_modules', name))}`)
  return [`hexlode@${manifest.version}`, ...codecs].join(' ')
}

/** Defines `__ENGINE_BUILD__`, which `#/features/engine/keys` reads. */
export function engineBuild(): Plugin {
  return {
    name: 'hexlode:engine-build',
    config(config) {
      return { define: { __ENGINE_BUILD__: JSON.stringify(engineBuildId(config.root)) } }
    },
  }
}
