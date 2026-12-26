/**
 * The static build as a host serves it: every listed page with its own head tags, the app shell for
 * a saved pipeline's tool, and a real 404. Run `pnpm build` first.
 */
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { SEO_PAGES } from "#/features/seo/constants";
import { absoluteUrl, pageTitle } from "#/features/seo/head";
import type { SeoPage } from "#/features/seo/types";
import { type ProductionApp, startProductionApp, waitForHeading } from "#/lib/__tests__/production-app";

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

describe("the built site", () => {
  it("serves every sitemap page, without a redirect, with its own head tags", async () => {
    const sitemap = await (await fetch(`${app.base}/sitemap.xml`)).text();
    const listed = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    const pages = Object.keys(SEO_PAGES) as SeoPage[];
    expect(listed).toEqual(pages.map((page) => absoluteUrl(SEO_PAGES[page].path)));

    const browser = await app.open("/");
    for (const page of pages) {
      const { path, description } = SEO_PAGES[page];
      // Parsed as served, so what a crawler reads without running scripts.
      const served = await browser.evaluate(async (address) => {
        const response = await fetch(address, { redirect: "manual" });
        const parsed = new DOMParser().parseFromString(await response.text(), "text/html");
        const all = (selector: string, attribute: string) =>
          [...parsed.querySelectorAll(selector)].map((element) => element.getAttribute(attribute));
        return {
          status: response.status,
          title: parsed.title,
          canonical: all('link[rel="canonical"]', "href"),
          description: all('meta[name="description"]', "content"),
          image: all('meta[property="og:image"]', "content"),
          structured: parsed.querySelectorAll('script[type="application/ld+json"]').length,
        };
      }, path);
      expect(served, path).toMatchObject({
        status: 200,
        title: pageTitle(page),
        canonical: [absoluteUrl(path)],
        description: [description],
      });
      expect(served.image, path).toHaveLength(1);
      expect(served.structured, path).toBeGreaterThan(0);
    }
    await browser.close();
  });

  it("opens the app for a saved pipeline's tool, whose id only a browser knows", async () => {
    const path = `/tools/${crypto.randomUUID()}`;
    expect((await fetch(`${app.base}${path}`)).status).toBe(200);
    const page = await app.open(path);
    await waitForHeading(page, "Pipeline not found");
    await page.close();
  });

  it.each([
    ["/no-such-page", "Page not found"],
    ["/tools/no-such-tool", "Pipeline not found"],
  ])("answers %s with 404", async (path, heading) => {
    expect((await fetch(`${app.base}${path}`)).status).toBe(404);
    const page = await app.open(path);
    await waitForHeading(page, heading);
    await page.close();
  });

  it("keeps the address without a trailing slash", async () => {
    const answer = await fetch(`${app.base}/convert/`, { redirect: "manual" });
    expect(answer.headers.get("location")).toBe("/convert");
  });
});
