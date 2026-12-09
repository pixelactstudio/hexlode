/// <reference lib="webworker" />
/**
 * The service worker, served at `/sw.js` in production builds (ADR 0015). The build step bundles
 * this file into one classic script and writes the build's precache list into it. It keeps the
 * app working offline.
 */
import type { PrecacheManifest } from "#/features/offline/worker";
import { createOfflineWorker } from "#/features/offline/worker";

declare const HEXLODE_PRECACHE_MANIFEST: PrecacheManifest;

const scope = self as unknown as ServiceWorkerGlobalScope;

const offline = createOfflineWorker(HEXLODE_PRECACHE_MANIFEST, {
  caches: scope.caches,
  fetch: (input, init) => scope.fetch(input, init),
  origin: scope.location.origin,
  clients: () => scope.clients.matchAll({ type: "window", includeUncontrolled: true }),
});

// A new build takes over as soon as it has its files. Tabs still running the earlier build keep
// loading its files from the earlier cache until they close.
scope.addEventListener("install", (event) => {
  event.waitUntil(offline.install().then(() => scope.skipWaiting()));
});

scope.addEventListener("activate", (event) => {
  event.waitUntil(offline.activate().then(() => scope.clients.claim()));
});

scope.addEventListener("fetch", (event) => {
  const response = offline.respond(event.request, (promise) => event.waitUntil(promise));
  if (response) event.respondWith(response);
});
