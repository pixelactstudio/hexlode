/**
 * The Vite plugin that writes the files a static host serves beside the pages: the crawler files,
 * the web app manifest and `version.json`, which names the deployed build.
 */
import type { Plugin } from "vite-plus";

import { robotsTxt, sitemapXml, webManifest } from "#/features/seo/files";
import type { PublicConfig } from "#/features/usage/types";

export function siteFiles({ appVersion, environment }: PublicConfig): Plugin {
  return {
    name: "hexlode:site-files",
    apply: "build",
    generateBundle() {
      if (this.environment?.name !== "client") return;
      const files = {
        // Every deployment but production shuts crawlers out.
        "robots.txt": robotsTxt({ indexable: environment === "production" }),
        "sitemap.xml": sitemapXml(),
        "manifest.webmanifest": JSON.stringify(webManifest()),
        "version.json": JSON.stringify({ version: appVersion ?? "dev" }),
      };
      for (const [fileName, source] of Object.entries(files)) this.emitFile({ type: "asset", fileName, source });
    },
  };
}
