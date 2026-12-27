import { describe, expect, it } from "vite-plus/test";

import { precacheUrls } from "#/features/offline/precache";

describe("precacheUrls", () => {
  it("keeps every script, style, font, codec and public file of the client build", () => {
    expect(
      precacheUrls([
        "assets/index-Ab12.js",
        "assets/styles-Cd34.css",
        "assets/figtree-latin-wght-normal-Ef56.woff2",
        "assets/avif_enc-Gh78.wasm",
        "assets/engine.worker-Ij90.js",
        "app-shell.html",
        "favicon.ico",
        "icons/icon-192.png",
        "screenshots/studio-dark-1920.webp",
        "licenses/jsquash.txt",
      ]),
    ).toEqual([
      "/app-shell.html",
      "/assets/avif_enc-Gh78.wasm",
      "/assets/engine.worker-Ij90.js",
      "/assets/figtree-latin-wght-normal-Ef56.woff2",
      "/assets/index-Ab12.js",
      "/assets/styles-Cd34.css",
      "/favicon.ico",
      "/icons/icon-192.png",
      "/licenses/jsquash.txt",
      "/screenshots/studio-dark-1920.webp",
    ]);
  });

  it("leaves out source maps, share cards, hidden files and the worker itself", () => {
    expect(
      precacheUrls(["assets/index-Ab12.js.map", "og/home.png", ".vite/manifest.json", "sw.js", "assets/index-Ab12.js"]),
    ).toEqual(["/assets/index-Ab12.js"]);
  });

  // The host never serves `_headers` or `_redirects`, so downloading one would fail the install.
  it("leaves out the host's rules, the crawler files and the deployed version", () => {
    expect(
      precacheUrls([
        "_headers",
        "_redirects",
        "schema/pipeline.schema.json",
        "robots.txt",
        "sitemap.xml",
        "version.json",
      ]),
    ).toEqual([]);
  });

  it("leaves out the threaded codecs, which no visitor's browser runs", () => {
    expect(
      precacheUrls([
        "assets/avif_enc_mt-Ab12.wasm",
        "assets/avif_enc_mt.worker-Cd34.js",
        "assets/jxl_enc_mt_simd-Ef56.js",
        "assets/jxl_enc-Gh78.wasm",
        "assets/webp_enc_simd-Ij90.wasm",
      ]),
    ).toEqual(["/assets/jxl_enc-Gh78.wasm", "/assets/webp_enc_simd-Ij90.wasm"]);
  });

  it("leaves out the SDK's engine, which only a demo in the docs runs", () => {
    expect(precacheUrls(["assets/sdk.worker-Ab12.js", "assets/engine.worker-Cd34.js"])).toEqual([
      "/assets/engine.worker-Cd34.js",
    ]);
  });

  it("lists each file once, whichever way its path is written", () => {
    expect(precacheUrls(["assets/a.js", "/assets/a.js", "assets\\b.js"])).toEqual(["/assets/a.js", "/assets/b.js"]);
  });
});
