/**
 * The service worker that keeps Hexlode working offline (ADR 0015). These constants are shared by
 * the worker, the page that registers it and the build step that writes its precache list, so this
 * file imports nothing.
 */

/** Where the worker is served. At the root, so its scope covers every page. */
export const SERVICE_WORKER_PATH = "/sw.js";

/**
 * A page prerendered with only the root route: the frame, with the page left to the browser.
 * Offline, a page that was never cached gets this shell, and the router renders the page. Online,
 * the host serves it for a saved pipeline's tool (`public/_redirects`).
 */
export const APP_SHELL_PATH = "/app-shell";

/** Every cache the worker owns starts with this, so it never deletes another feature's cache. */
export const CACHE_PREFIX = "hexlode-";

/** The build's files, named per build version: `hexlode-app-<version>`. */
export const APP_CACHE_PREFIX = `${CACHE_PREFIX}app-`;

/** Copies of pages, named per build version: `hexlode-pages-<version>`. */
export const PAGE_CACHE_PREFIX = `${CACHE_PREFIX}pages-`;

/** Caches earlier versions made that no version uses now: the share target's photos. */
export const OBSOLETE_CACHES: readonly string[] = [`${CACHE_PREFIX}share`];

/** Where the build's scripts, styles and codecs live. Their names change with their contents. */
export const BUILD_FILES_PATH = "/assets/";

/**
 * Where the current build's cache notes the tabs open when it took over. The files of earlier
 * builds are deleted once none of them is open. No page or file has this path.
 */
export const EARLIER_BUILD_TABS_KEY = "/.hexlode/earlier-build-tabs";

/** Paths the worker never answers, even for a page load: they say what is deployed now. */
export const NETWORK_ONLY_PREFIXES = ["/version.json"] as const;

/**
 * Build output the worker does not download: source maps, the share cards only link previews
 * show, hidden files such as Vite's manifest, the worker itself, what only the host or a crawler
 * reads, the SDK's engine and the threaded codecs. No browser can run those: the site is not cross-origin isolated, so codecs run on one thread.
 */
export const PRECACHE_SKIPPED: readonly RegExp[] = [
  /\.map$/,
  /^og\//,
  /(^|\/)\./,
  /^sw\.js$/,
  /^_(headers|redirects)$/,
  /^(robots\.txt|sitemap\.xml|version\.json)$/,
  /^assets\/\w+_enc_mt(_simd)?[.-]/,
  // Read by editors, never by the site.
  /^schema\//,
  // The pictures of the docs and the guides.
  /^examples\//,
  // The SDK's own engine, which only the demo in the docs runs.
  /^assets\/sdk\.worker[.-]/,
];
