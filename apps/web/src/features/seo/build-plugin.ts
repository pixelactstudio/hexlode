/**
 * The Vite plugin that writes the files a static host serves beside the pages: the crawler files,
 * the web app manifest, `version.json`, which names the deployed build, and the JSON Schemas that
 * pipeline files name, so editors can check them.
 */
import type { Plugin } from "vite-plus";

import { nodeSettingsJsonSchemas, pipelineJsonSchema } from "@hexlode/format";
import { robotsTxt, sitemapXml, webManifest } from "#/features/seo/files";
import type { PublicConfig } from "#/features/usage/types";

/** The schemas at the addresses in their `$id`. */
function schemaFiles() {
  const schemas = [pipelineJsonSchema(), ...nodeSettingsJsonSchemas().map(({ schema }) => schema)];
  return Object.fromEntries(
    schemas.map((schema) => [new URL(schema.$id).pathname.slice(1), JSON.stringify(schema, null, 2)]),
  );
}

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
        ...schemaFiles(),
      };
      for (const [fileName, source] of Object.entries(files)) this.emitFile({ type: "asset", fileName, source });
    },
  };
}
