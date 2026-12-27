/**
 * The crawler and install files at `/robots.txt`, `/sitemap.xml` and `/manifest.webmanifest`, and
 * the pages the build prerenders. Each is built from the page list in `constants.ts`, so a new page
 * shows up in all of them.
 */
import { DOCS_SEARCH_PATH } from "#/features/docs/constants";
import { DOC_PATHS } from "#/features/docs/paths";
import { GUIDE_PATHS } from "#/features/guides/paths";
import { APP_SHELL_PATH } from "#/features/offline/constants";
import { ICON_SIZES, SEO_PAGES, SITE_NAME, SITE_URL, THEME_COLOUR } from "#/features/seo/constants";
import { absoluteUrl } from "#/features/seo/head";

/** The pages of the docs under `/docs`, which is in `SEO_PAGES` itself. */
const DOCS = DOC_PATHS.filter((path) => path !== SEO_PAGES.docs.path);

/**
 * Every page the build writes as HTML: the listed ones, the docs, the guides, Autopilot and the pipeline link page, which
 * no search engine lists, the app shell and 404. A page route missing here is a 404 on the host.
 */
export const PRERENDERED_PATHS = [
  ...Object.values(SEO_PAGES).map(({ path }) => path),
  ...DOCS,
  ...GUIDE_PATHS,
  DOCS_SEARCH_PATH,
  "/autopilot",
  "/tools/shared",
  APP_SHELL_PATH,
  "/404",
];

/**
 * Production lets crawlers in, built-in tool pages included, except on the pipeline link page, whose pipeline lives after the `#` of a shared link. Saved pipeline tools
 * live in one visitor's browser and render `noindex`. Every other deployment shuts crawlers out.
 */
export function robotsTxt({ indexable }: { indexable: boolean }) {
  if (!indexable) return "User-agent: *\nDisallow: /\n";
  return ["User-agent: *", "Allow: /", "Disallow: /tools/shared", "", `Sitemap: ${SITE_URL}/sitemap.xml`, ""].join(
    "\n",
  );
}

export function sitemapXml() {
  const articles = [...DOCS, ...GUIDE_PATHS].map((path) => ({ path, changeFrequency: "monthly", priority: 0.6 }));
  const urls = [...Object.values(SEO_PAGES), ...articles].map(
    ({ path, changeFrequency, priority }) =>
      `  <url>\n    <loc>${absoluteUrl(path)}</loc>\n    <changefreq>${changeFrequency}</changefreq>\n    <priority>${priority.toFixed(1)}</priority>\n  </url>`,
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

/** The web app manifest, so Hexlode can be installed and opened like an app. */
export function webManifest() {
  return {
    name: SITE_NAME,
    short_name: SITE_NAME,
    description: SEO_PAGES.home.description,
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: THEME_COLOUR,
    theme_color: THEME_COLOUR,
    categories: ["photo", "productivity", "utilities"],
    icons: [
      {
        src: `/icons/icon-${ICON_SIZES.small}.png`,
        sizes: `${ICON_SIZES.small}x${ICON_SIZES.small}`,
        type: "image/png",
      },
      {
        src: `/icons/icon-${ICON_SIZES.large}.png`,
        sizes: `${ICON_SIZES.large}x${ICON_SIZES.large}`,
        type: "image/png",
      },
      {
        src: `/icons/maskable-${ICON_SIZES.large}.png`,
        sizes: `${ICON_SIZES.large}x${ICON_SIZES.large}`,
        type: "image/png",
        purpose: "maskable",
      },
      { src: "/hexlode-mark.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
