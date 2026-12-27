import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { DOC_PATHS } from "#/features/docs/paths";
import { GUIDE_PATHS } from "#/features/guides/paths";
import { SEO_PAGES, SITE_URL } from "#/features/seo/constants";
import { PRERENDERED_PATHS, robotsTxt, sitemapXml, webManifest } from "#/features/seo/files";

/** Whether a crawler may fetch `path`: the longest matching rule wins, as Google reads it. */
function crawlable(text: string, path: string) {
  const rules = [...text.matchAll(/^(Allow|Disallow): (\S+)$/gm)]
    .map(([, kind, prefix]) => ({ allow: kind === "Allow", prefix }))
    .filter(({ prefix }) => path.startsWith(prefix))
    .toSorted((a, b) => b.prefix.length - a.prefix.length || Number(b.allow) - Number(a.allow));
  return rules[0]?.allow ?? true;
}

describe("PRERENDERED_PATHS", () => {
  it("has a file for every page route, so none is a 404 on the host", () => {
    // Read as text: importing the route tree would load every page. Routes with a `$` parameter
    // have no single address.
    const tree = readFileSync("src/routeTree.gen.ts", "utf8");
    const union = /\n\s*to:((?:\s*\| '[^']+')+)/.exec(tree)?.[1] ?? "";
    const pages = [...union.matchAll(/'([^']+)'/g)].map(([, path = ""]) => path).filter((path) => !path.includes("$"));
    expect(pages).toContain("/");
    expect(pages.filter((path) => !PRERENDERED_PATHS.includes(path))).toEqual([]);
  });
});

describe("robotsTxt", () => {
  it("lets crawlers in on production and points them at the sitemap", () => {
    const text = robotsTxt({ indexable: true });
    expect(text).toContain("User-agent: *");
    expect(text).toContain("Allow: /");
    expect(text).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
  });

  it("lets crawlers reach every page in the sitemap, built-in tools included", () => {
    const text = robotsTxt({ indexable: true });
    for (const page of Object.values(SEO_PAGES)) expect(crawlable(text, page.path), page.path).toBe(true);
    expect(crawlable(text, "/tools/heic-to-jpg")).toBe(true);
  });

  it("keeps crawlers away from the pipeline link page", () => {
    const text = robotsTxt({ indexable: true });
    expect(crawlable(text, "/tools/shared")).toBe(false);
  });

  it("shuts crawlers out everywhere else", () => {
    const text = robotsTxt({ indexable: false });
    expect(text).toContain("Disallow: /");
    expect(text).not.toContain("Allow: /\n");
    expect(text).not.toContain("Sitemap:");
  });
});

describe("sitemapXml", () => {
  const xml = sitemapXml();

  it("lists every page at its production address", () => {
    const locations = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    const pages = Object.values(SEO_PAGES).map((page) => (page.path === "/" ? SITE_URL : SITE_URL + page.path));
    expect(locations).toEqual(
      expect.arrayContaining([...pages, ...[...DOC_PATHS, ...GUIDE_PATHS].map((path) => SITE_URL + path)]),
    );
    expect(new Set(locations).size).toBe(locations.length);
  });

  it("is a sitemap document", () => {
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
    expect(xml).toContain("<changefreq>weekly</changefreq>");
    expect(xml).toContain("<priority>1.0</priority>");
  });
});

describe("webManifest", () => {
  it("names the app and offers installable icons", () => {
    const manifest = webManifest();
    expect(manifest.name).toBe("Hexlode");
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  });
});

describe("webManifest for the installed app", () => {
  const manifest = webManifest();
  it("meets the install criteria", () => {
    expect(manifest).toMatchObject({ id: "/", scope: "/", start_url: "/", display: "standalone" });
    expect(manifest.short_name.length).toBeLessThanOrEqual(12);
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sizes: "192x192", type: "image/png" }),
        expect.objectContaining({ sizes: "512x512", type: "image/png" }),
      ]),
    );
    expect(manifest).not.toHaveProperty("prefer_related_applications", true);
  });
});
