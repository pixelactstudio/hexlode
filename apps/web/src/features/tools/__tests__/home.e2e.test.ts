/**
 * Exit gate for version 4: the home page fits a 1440 × 900 laptop screen, so every tool is found
 * without scrolling. Run `pnpm build` first.
 */
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { inspectImageHeader } from "@hexlode/core/image-input";

import {
  FIXTURES,
  type ProductionApp,
  runAndDownload,
  startProductionApp,
  waitForHeading,
} from "#/lib/__tests__/production-app";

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

  it("takes images first and carries them into the tool, and from there into the next one", async () => {
    const page = await app.open("/");
    await page.locator("input[type=file][accept]").first().setInputFiles(join(FIXTURES, "photo.jpg"));
    await page.getByText("Pick a tool below. Your images come with you.").waitFor();
    await page.getByRole("navigation", { name: "Tools" }).getByRole("link", { name: "Resize" }).click();
    await page.waitForURL(/\/resize$/);
    // The image is there without adding it again, and it runs.
    const resized = await runAndDownload(page, "Resize 1 image");
    expect(inspectImageHeader(resized.slice().buffer)).toMatchObject({ format: "jpeg", width: 48, height: 32 });

    await page.getByRole("link", { name: "Tools", exact: true }).click();
    await page.waitForURL(/\/$/);
    await page.getByRole("navigation", { name: "Tools" }).getByRole("link", { name: "Rotate" }).click();
    await page.getByRole("button", { name: "Rotate 1 image" }).waitFor();
    await page.close();
  });

  it.each(["/", "/convert", "/crop"])("keeps %s inside a phone's width", async (path) => {
    const page = await app.open(path);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("heading", { level: 1 }).waitFor();
    // Anything wider than the screen would be cut off: the page cannot be panned to it.
    const cut = await page.evaluate(() =>
      [...document.querySelectorAll("main button, main a, main [role=radio], main h1, main p")]
        .filter((element) => element.getBoundingClientRect().width > 1)
        .filter((element) => element.getBoundingClientRect().right > window.innerWidth + 1)
        .map((element) => element.textContent),
    );
    expect(cut).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.close();
  });
});
