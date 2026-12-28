/**
 * Exit gate for version 4: the home page fits a 1440 × 900 laptop screen with its footer, so every
 * tool is found without scrolling. Run `pnpm build` first.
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
  it.each([
    [1440, 900],
    // The same laptop, less the browser's own bars.
    [1440, 790],
    [2560, 1300],
  ])("fits %i × %i with its footer, without scrolling", async (width, height) => {
    const page = await app.open("/");
    await page.setViewportSize({ width, height });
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

    expect(await page.getByText("Open the Studio", { exact: true }).first().isVisible()).toBe(true);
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

  it("takes problem reports without a GitHub account", async () => {
    const page = await app.open("/");
    const footer = page.getByRole("contentinfo");
    const report = footer.getByRole("link", { name: "Report a problem" });
    expect(await report.getAttribute("href")).toMatch(/^mailto:hello@pixelactstudio\.com\?/);
    // For people whose mail does not open from a link.
    expect(await footer.innerText()).toContain("hello@pixelactstudio.com");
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
