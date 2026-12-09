/**
 * Vite plugins and options for an app that runs the engine in the browser.
 *
 * `engineBuild` names the engine's build in step cache keys. The step cache outlives app updates
 * in OPFS, so every key includes the app version and the versions of the codecs that made the
 * result: a fixed node or an upgraded codec misses the cache instead of returning stale output.
 * The codecs are dependencies of `@hexlode/core`, so their versions are read from there.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin } from "vite-plus";

/** jSquash loads its WebAssembly with `new URL(..., import.meta.url)`, which pre-bundling breaks. */
export const JSQUASH_PACKAGES = [
  "@jsquash/avif",
  "@jsquash/jpeg",
  "@jsquash/jxl",
  "@jsquash/oxipng",
  "@jsquash/png",
  "@jsquash/qoi",
  "@jsquash/resize",
  "@jsquash/webp",
];

/**
 * Dependency options for any Vite config that loads the engine. libheif-js ships a CommonJS loader,
 * which must be pre-bundled; it is a dependency of `@hexlode/core`, so it is named through it.
 * Listing it keeps a first run from finding it late and reloading the page mid-test.
 */
export const ENGINE_OPTIMIZE_DEPS = {
  exclude: JSQUASH_PACKAGES,
  include: ["@hexlode/core > libheif-js/libheif-wasm/libheif.js"],
};

/** Packages whose code decides what the engine writes, besides Hexlode itself. */
const CODEC_PACKAGE = /^(@jsquash\/|libheif-js$)/;

function readManifest(directory: string) {
  return JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
    version: string;
    dependencies?: Record<string, string>;
  };
}

/** The folder of `@hexlode/core` as the workspace at `root` resolves it. */
export function coreDirectory(root = process.cwd()) {
  const require = createRequire(join(root, "package.json"));
  return dirname(require.resolve("@hexlode/core/package.json"));
}

/**
 * The folder of one of core's dependencies. pnpm links each direct dependency into the package's
 * own node_modules; some codecs do not export their package.json, so it is not resolved.
 */
function dependencyDirectory(core: string, name: string) {
  return join(core, "node_modules", name);
}

/** `hexlode@<app version>` followed by each codec package of the engine and its version. */
export function engineBuildId(root = process.cwd()) {
  const core = coreDirectory(root);
  const codecs = Object.keys(readManifest(core).dependencies ?? {})
    .filter((name) => CODEC_PACKAGE.test(name))
    .toSorted()
    .map((name) => `${name}@${readManifest(dependencyDirectory(core, name)).version}`);
  return [`hexlode@${readManifest(root).version}`, ...codecs].join(" ");
}

/** Defines `HEXLODE_ENGINE_BUILD`, which `ENGINE_BUILD` in `@hexlode/core/engine` reads. */
export function engineBuild(): Plugin {
  return {
    name: "hexlode:engine-build",
    config(config) {
      return { define: { HEXLODE_ENGINE_BUILD: JSON.stringify(engineBuildId(config.root)) } };
    },
  };
}

/**
 * Where the HEIC decoder's source is, as the LGPL asks (ADR 0016). libheif-js packs the build of
 * libheif-emscripten with the same version, which runs libheif's own build-emscripten.sh; that
 * script names the libde265 version it compiles in.
 */
function libheifNotice(version: string) {
  return [
    `Hexlode decodes HEIC and HEIF photos with libheif and its libde265 HEVC decoder, both under`,
    `the GNU Lesser General Public License 3.0, compiled to WebAssembly by libheif-js ${version}.`,
    "They are served as separate files (libheif.js and libheif.wasm) and loaded only when a HEIC",
    "image is opened, so they can be replaced with another build of the same library.",
    "",
    "Source code:",
    `  libheif-js         https://github.com/catdad-experiments/libheif-js/tree/${version}`,
    `  libheif build      https://github.com/catdad-experiments/libheif-emscripten/tree/v${version}`,
    `  libheif            https://github.com/strukturag/libheif/tree/v${version}`,
    `  libde265 version   https://github.com/strukturag/libheif/blob/v${version}/build-emscripten.sh`,
    "  libde265           https://github.com/strukturag/libde265",
  ].join("\n");
}

/**
 * Ships every codec's licence with the app, as ADRs 0002 and 0016 require, at
 * /licenses/jsquash.txt: the jSquash codecs, then libheif.
 */
export function codecLicences(): Plugin {
  let root = process.cwd();
  return {
    name: "hexlode:codec-licences",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    generateBundle() {
      if (this.environment?.name !== "client") return;
      const core = coreDirectory(root);
      const section = (name: string, file: string) => {
        const path = join(dependencyDirectory(core, name), file);
        return existsSync(path) ? [`==> ${name}/${file} <==\n\n${readFileSync(path, "utf8")}`] : [];
      };
      const jsquash = JSQUASH_PACKAGES.flatMap((name) => [
        ...section(name, "LICENSE"),
        ...section(name, "codec/LICENSE.codec.md"),
      ]);
      const libheif = dependencyDirectory(core, "libheif-js");
      const licence = join(libheif, "libheif-wasm/LICENSE");
      this.emitFile({
        type: "asset",
        fileName: "licenses/jsquash.txt",
        source: [
          "Hexlode encodes and decodes images with jSquash codecs, and decodes HEIC with libheif.",
          ...jsquash,
          libheifNotice(readManifest(libheif).version),
          `==> libheif-js/libheif-wasm/LICENSE <==\n\n${readFileSync(licence, "utf8")}`,
        ].join("\n\n"),
      });
    },
  };
}
