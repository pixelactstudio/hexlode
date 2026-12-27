/**
 * The static build as a host serves it: every listed page with its own head tags, the app shell for
 * a saved pipeline's tool, and a real 404. Run `pnpm build` first.
 */
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { DOC_PATHS } from "#/features/docs/paths";
import { GUIDE_PATHS } from "#/features/guides/paths";
import { SEO_PAGES } from "#/features/seo/constants";
import { absoluteUrl, pageTitle } from "#/features/seo/head";
import type { SeoPage } from "#/features/seo/types";
import { type ProductionApp, startProductionApp, waitForHeading } from "#/lib/__tests__/production-app";

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

/** Opens a page and waits until it is quiet, keeping every error thrown on it, such as React's. */
async function openWatched(path: string) {
  const page = await app.context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const response = await page.goto(`${app.base}${path}`, { waitUntil: "networkidle" });
  return { page, errors, status: response?.status() };
}

const notFoundTitle = "Page not found | Hexlode";

describe("the built site", () => {
  it("serves every sitemap page, without a redirect, with its own head tags", async () => {
    const sitemap = await (await fetch(`${app.base}/sitemap.xml`)).text();
    const listed = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1]);
    const pages = Object.keys(SEO_PAGES) as SeoPage[];
    expect(listed).toEqual(expect.arrayContaining(pages.map((page) => absoluteUrl(SEO_PAGES[page].path))));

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

  it("hydrates every sitemap page without an error and keeps its title", async () => {
    for (const page of Object.keys(SEO_PAGES) as SeoPage[]) {
      const { path } = SEO_PAGES[page];
      const opened = await openWatched(path);
      expect(await opened.page.title(), path).toBe(pageTitle(page));
      expect(opened.errors, path).toEqual([]);
      await opened.page.close();
    }
  });

  it("serves every page of the docs with its text, and hydrates it without an error", async () => {
    for (const path of [...DOC_PATHS, ...GUIDE_PATHS]) {
      const served = await fetch(`${app.base}${path}`, { redirect: "manual" });
      expect(served.status, path).toBe(200);
      const html = await served.text();
      expect(html, path).toContain(`<link rel="canonical" href="${absoluteUrl(path)}"`);
      expect(html, path).toContain("</article>");
      const { page, errors } = await openWatched(path);
      expect(errors, path).toEqual([]);
      await page.close();
    }
  });

  it("finds a page of the docs by a word in it", async () => {
    const page = await app.open("/docs");
    await page
      .getByRole("button", { name: /Search/ })
      .first()
      .click();
    await page.getByRole("dialog").getByRole("combobox").fill("blurhash");
    await page.getByRole("dialog").getByRole("option", { name: "Output and encoding nodes" }).first().click();
    await page.waitForURL(/\/docs\/nodes\/output/);
    await page.close();
  });

  it("sends the guides that became docs there for good", async () => {
    const answer = await fetch(`${app.base}/guides/ai-agent`, { redirect: "manual" });
    expect(answer.status).toBe(301);
    expect(answer.headers.get("location")).toBe("/docs/cli/mcp");
  });

  it("opens the app for a saved pipeline's tool, whose id only a browser knows", async () => {
    const path = `/tools/${crypto.randomUUID()}`;
    const { page, errors, status } = await openWatched(path);
    expect(status).toBe(200);
    await waitForHeading(page, "Pipeline not found");
    expect(errors).toEqual([]);
    await page.close();
  });

  it.each(["/no-such-page", "/a/b/c", "/docs/no-such-page"])(
    "answers %s as a page not found, without an error",
    async (path) => {
      const served = await (await fetch(`${app.base}${path}`)).text();
      expect(served).toContain(`<title>${notFoundTitle}</title>`);
      expect(served).toContain('content="noindex');

      const { page, errors, status } = await openWatched(path);
      expect(status).toBe(404);
      await waitForHeading(page, "Page not found");
      expect(await page.title()).toBe(notFoundTitle);
      expect(await page.locator('meta[name="robots"]').first().getAttribute("content")).toContain("noindex");
      expect(errors).toEqual([]);
      await page.close();
    },
  );

  it.each([
    ["/tools/no-such-tool", "Pipeline not found"],
    ["/tools/no/such-tool", "Page not found"],
  ])("answers %s with 404, without an error", async (path, heading) => {
    const { page, errors, status } = await openWatched(path);
    expect(status).toBe(404);
    await waitForHeading(page, heading);
    expect(errors).toEqual([]);
    await page.close();
  });

  it("keeps the address without a trailing slash", async () => {
    const answer = await fetch(`${app.base}/convert/`, { redirect: "manual" });
    expect(answer.headers.get("location")).toBe("/convert");
  });
});
