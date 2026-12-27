/**
 * Exit gate for version 4: the home page fits a 1440 × 900 laptop screen, so every tool is found
 * without scrolling. Only the footer is below. Run `pnpm build` first.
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
  it("fits 1440 × 900 without scrolling, with only the footer below", async () => {
    const page = await app.open("/");
    expect(page.viewportSize()).toEqual({ width: 1440, height: 900 });
    await waitForHeading(page, "Image tools that run in your browser");
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    const overflow = await page.evaluate(() => {
      const root = document.scrollingElement ?? document.documentElement;
      return {
        main: Math.round(document.querySelector("main")?.getBoundingClientRect().bottom ?? 0) - root.clientHeight,
        horizontal: root.scrollWidth - root.clientWidth,
      };
    });
    expect(overflow).toEqual({ main: 0, horizontal: 0 });

    // The way into the Studio is on the screen.
    const studio = await page.getByText("Open the Studio", { exact: true }).first().boundingBox();
    expect(studio).not.toBeNull();
    expect((studio?.y ?? 900) + (studio?.height ?? 0)).toBeLessThanOrEqual(900);
    await page.close();
  });

  it("reaches a tool from the top bar, which closes its menu", async () => {
    const page = await app.open("/");
    await page.getByRole("button", { name: "Tools", exact: true }).click();
    const menu = page.getByRole("group", { name: "Tools" });
    await menu.getByRole("link", { name: /^Crop/ }).click();
    await waitForHeading(page, "Crop images");
    await menu.waitFor({ state: "hidden" });
    await page.close();
  });

  it("reaches a tool from the menu on a phone", async () => {
    const page = await app.open("/docs");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Crop" }).click();
    await waitForHeading(page, "Crop images");
    await page.close();
  });

  it("credits Damn Labs and Pixelact Studio in the footer", async () => {
    const page = await app.open("/");
    const footer = page.getByRole("contentinfo");
    expect(await footer.innerText()).toContain("Built by Damn Labs, a Pixelact Studio product.");
    const makers = footer.getByRole("link", { name: "Pixelact Studio" });
    expect(await makers.first().getAttribute("href")).toBe("https://pixelactstudio.com");
    await page.close();
  });

  it("has images follow from one tool, by way of the home page, into the next", async () => {
    const page = await app.open("/resize");
    await page.locator("input[type=file][accept]").first().setInputFiles(join(FIXTURES, "photo.jpg"));
    const resized = await runAndDownload(page, "Resize 1 image");
    expect(inspectImageHeader(resized.slice().buffer)).toMatchObject({ format: "jpeg", width: 48, height: 32 });

    await page.getByRole("link", { name: "Hexlode", exact: true }).click();
    await page.waitForURL(/\/$/);
    // The card's text: its link is for screen readers and keyboards, one pixel wide.
    await page.getByRole("navigation", { name: "Tools" }).getByText("Rotate", { exact: true }).click();
    // The image is there without adding it again.
    await page.getByRole("button", { name: "Rotate 1 image" }).waitFor();
    await page.close();
  });

  it.each(["/tools/instagram-no-crop", "/tools/favicon-generator"])(
    "sends the old address %s to the Studio for good",
    async (path) => {
      const answer = await fetch(`${app.base}${path}`, { redirect: "manual" });
      expect(answer.status).toBe(301);
      expect(new URL(answer.headers.get("location") ?? "", app.base).pathname).toBe("/studio");
    },
  );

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
