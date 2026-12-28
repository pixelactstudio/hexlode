/**
 * The top bar stays where it is on every page but the Studio, and each page starts under its logo.
 * Run `pnpm build` first.
 */
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { type ProductionApp, startProductionApp } from "#/lib/__tests__/production-app";

/** A 2K screen, where pages of different widths would stand far apart. */
const WIDE = { width: 2560, height: 1440 };
/** The space beside a 1440px frame on it, and the frame's own padding. */
const EDGE = (WIDE.width - 1440) / 2 + 24;

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

describe("on a wide screen", () => {
  it.each([
    ["/", "main h2"],
    ["/convert", "main h1"],
    ["/docs", "#nd-sidebar a"],
    ["/guides", "main h1"],
    ["/guides/remove-location-from-photos", "main article a"],
  ])("keeps the top bar in place on %s", async (path, first) => {
    const page = await app.open(path);
    await page.setViewportSize(WIDE);
    const left = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => Math.round(element.getBoundingClientRect().left));
    // The page opens at another size, and its layout takes a moment to follow.
    await expect.poll(() => left('header a[href="/"] svg'), { timeout: 5000 }).toBe(EDGE);
    // Headings sit at the edge, or a small step in, such as a tool's name beside its icon.
    const start = await left(first);
    expect(start).toBeGreaterThanOrEqual(EDGE);
    expect(start).toBeLessThanOrEqual(EDGE + 60);
    await page.close();
  });

  it("spans the window in the Studio", async () => {
    const page = await app.open("/studio");
    await page.setViewportSize(WIDE);
    const bar = page.locator("header > div").first();
    await expect.poll(async () => (await bar.boundingBox())?.width, { timeout: 5000 }).toBe(WIDE.width);
    await page.close();
  });
});
