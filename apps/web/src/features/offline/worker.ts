/**
 * What the service worker does, as plain functions over Cache Storage and the network, so tests
 * can run it with a fake network. `service-worker.ts` wires it to the worker's events (ADR 0015).
 */
import {
  APP_CACHE_PREFIX,
  APP_SHELL_PATH,
  BUILD_FILES_PATH,
  EARLIER_BUILD_TABS_KEY,
  NETWORK_ONLY_PREFIXES,
  OBSOLETE_CACHES,
  PAGE_CACHE_PREFIX,
} from "#/features/offline/constants";

/** What the build hands the worker: its version and the files and pages to keep. */
export interface PrecacheManifest {
  /** Changes whenever any build file changes; names this build's caches. */
  version: string;
  /** Every build file, as root-relative URLs. */
  urls: string[];
  /** Pages downloaded on install, so they open offline before they are first visited. */
  pages: string[];
}

export interface WorkerDeps {
  caches: CacheStorage;
  fetch: typeof fetch;
  /** The site's origin; the worker answers nothing from other origins. */
  origin: string;
  /** The open tabs of the site, controlled by any worker or none. Without it, none are open. */
  clients?: () => Promise<readonly { id: string }[]>;
}

type WaitUntil = (promise: Promise<unknown>) => void;

/** The build's own scripts and styles a page loads, as root-relative paths. */
const BUILD_FILE = new RegExp(`(?:src|href)="(${BUILD_FILES_PATH}[^"?#]+)"`, "g");

export function createOfflineWorker(manifest: PrecacheManifest, deps: WorkerDeps) {
  const appCache = `${APP_CACHE_PREFIX}${manifest.version}`;
  const pageCache = `${PAGE_CACHE_PREFIX}${manifest.version}`;
  const precached = new Set(manifest.urls);

  /**
   * Keeps a copy of a page, unless it loads build files this worker lacks: a page served by a
   * newer deploy than this worker could not start offline.
   */
  async function keepPage(url: string, response: Response) {
    const html = await response.text();
    for (const [, path] of html.matchAll(BUILD_FILE)) if (!precached.has(path)) return;
    const cache = await deps.caches.open(pageCache);
    // The body is already decoded, so only its type carries over.
    const type = response.headers.get("content-type") ?? "text/html; charset=utf-8";
    await cache.put(url, new Response(html, { headers: { "content-type": type } }));
  }

  async function downloadPage(path: string) {
    const url = new URL(path, deps.origin).href;
    try {
      const response = await deps.fetch(new Request(url, { cache: "no-cache" }));
      if (response.ok) await keepPage(url, response);
    } catch {
      // A page that fails to download opens from the app shell instead.
    }
  }

  /** The copy of a page, the same page with another query, or the app shell. */
  async function offlinePage(request: Request) {
    const pages = await deps.caches.open(pageCache);
    const copy =
      (await pages.match(request.url)) ??
      (await pages.match(request.url, { ignoreSearch: true })) ??
      (await pages.match(new URL(APP_SHELL_PATH, deps.origin).href));
    return copy ?? Response.error();
  }

  async function answerPage(request: Request, waitUntil: WaitUntil) {
    let response: Response;
    try {
      response = await deps.fetch(request);
    } catch {
      return offlinePage(request);
    }
    if (response.ok && response.type !== "opaqueredirect") {
      waitUntil(keepPage(request.url, response.clone()));
    }
    return response;
  }

  async function answerFile(request: Request) {
    // Blocked storage rejects every cache read, and the network still has the file.
    const cached = await deps.caches.match(request.url, { cacheName: appCache }).catch(() => undefined);
    return cached ?? deps.fetch(request);
  }

  async function earlierBuildCaches() {
    return (await deps.caches.keys()).filter((name) => name.startsWith(APP_CACHE_PREFIX) && name !== appCache);
  }

  /**
   * A file of an earlier build, which a tab opened before this worker took over can still ask
   * for, such as a codec it had not used yet. The server no longer has it after a deploy.
   */
  async function answerEarlierFile(request: Request) {
    for (const name of await earlierBuildCaches()) {
      const cached = await deps.caches.match(request.url, { cacheName: name });
      if (cached) return cached;
    }
    return deps.fetch(request);
  }

  async function openTabIds() {
    return ((await deps.clients?.()) ?? []).map(({ id }) => id);
  }

  /** Deletes the files of earlier builds once no tab that was open when this worker took over is. */
  async function retireEarlierBuilds() {
    const earlier = await earlierBuildCaches();
    if (earlier.length === 0) return;
    const cache = await deps.caches.open(appCache);
    const key = new URL(EARLIER_BUILD_TABS_KEY, deps.origin).href;
    const kept = await cache.match(key);
    const waitingFor: string[] = kept ? await kept.json() : [];
    const open = new Set(await openTabIds());
    if (waitingFor.some((id) => open.has(id))) return;
    await Promise.all(earlier.map((name) => deps.caches.delete(name)));
    await cache.delete(key);
  }

  return {
    /** Downloads every build file and the main pages. Fails, so the worker retries later, if a build file is missing. */
    async install() {
      const cache = await deps.caches.open(appCache);
      await Promise.all(
        manifest.urls.map(async (url) => {
          const request = new Request(new URL(url, deps.origin), { cache: "no-cache" });
          const response = await deps.fetch(request);
          if (!response.ok) throw new Error(`${url} answered ${response.status}`);
          await cache.put(request, response);
        }),
      );
      await Promise.all(manifest.pages.map(downloadPage));
    },
    /**
     * Deletes the pages of earlier builds and caches earlier versions left behind. The files of
     * earlier builds stay while a tab that may run one is open. Caches of other features stay.
     */
    async activate() {
      const names = await deps.caches.keys();
      await Promise.all(
        names
          .filter(
            (name) => OBSOLETE_CACHES.includes(name) || (name.startsWith(PAGE_CACHE_PREFIX) && name !== pageCache),
          )
          .map((name) => deps.caches.delete(name)),
      );
      if ((await earlierBuildCaches()).length > 0) {
        const cache = await deps.caches.open(appCache);
        const tabs = new Response(JSON.stringify(await openTabIds()), {
          headers: { "content-type": "application/json" },
        });
        await cache.put(new URL(EARLIER_BUILD_TABS_KEY, deps.origin).href, tabs);
      }
      await retireEarlierBuilds();
    },
    /**
     * The response to a request the worker answers, or undefined to leave the request to the
     * network untouched.
     */
    respond(request: Request, waitUntil: WaitUntil): Promise<Response> | undefined {
      const url = new URL(request.url);
      if (url.origin !== deps.origin || request.method !== "GET") return undefined;
      if (NETWORK_ONLY_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return undefined;
      if (request.mode === "navigate") {
        waitUntil(retireEarlierBuilds());
        return answerPage(request, waitUntil);
      }
      if (precached.has(url.pathname)) return answerFile(request);
      if (url.pathname.startsWith(BUILD_FILES_PATH)) return answerEarlierFile(request);
      return undefined;
    },
  };
}
