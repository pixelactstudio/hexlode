/**
 * Exit gate for version 4: the home page fits a 1440 × 900 laptop screen, so every tool is found
 * without scrolling. Run `pnpm build` first.
 */
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { type ProductionApp, startProductionApp, waitForHeading } from "#/lib/__tests__/production-app";

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

describe("the home page", () => {
  it("fits 1440 × 900 without scrolling either way", async () => {
    const page = await app.open("/");
    expect(page.viewportSize()).toEqual({ width: 1440, height: 900 });
    await waitForHeading(page, "Image tools that run in your browser");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    const overflow = await page.evaluate(() => {
      const root = document.scrollingElement ?? document.documentElement;
      return {
        vertical: root.scrollHeight - root.clientHeight,
        horizontal: root.scrollWidth - root.clientWidth,
      };
    });
    expect(overflow).toEqual({ vertical: 0, horizontal: 0 });

    // Trying to scroll moves nothing.
    await page.mouse.move(720, 450);
    await page.mouse.wheel(400, 600);
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }))).toEqual({ x: 0, y: 0 });

    // The way into the Studio is on the screen.
    const studio = await page.getByText("Open the Studio", { exact: true }).first().boundingBox();
    expect(studio).not.toBeNull();
    expect((studio?.y ?? 900) + (studio?.height ?? 0)).toBeLessThanOrEqual(900);
    await page.close();
  });
});
