/**
 * Images given to a tool page before its scripts have run, as on a slow connection, are not lost.
 * The scripts are held back until the images are given. Run `pnpm build` first.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { FIXTURES, type ProductionApp, startProductionApp } from "#/lib/__tests__/production-app";
import { QUICK_TOOL_DEFINITIONS } from "#/features/quick-tools/tools";

const PHOTO = join(FIXTURES, "photo.jpg");
const FILE_INPUT = 'input[type="file"]:not([hidden])';

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

/** Opens Convert with its HTML shown and its scripts still on the way. */
async function openBeforeScripts() {
  // A context of its own, without the service worker, which would serve the scripts unseen.
  const context = await app.context.browser()?.newContext({ serviceWorkers: "block" });
  if (!context) throw new Error("The app's context has no browser.");
  const page = await context.newPage();
  // Assigned at once: a promise runs its executor as it is made.
  let loadScripts!: () => void;
  const held = new Promise<void>((resolve) => {
    loadScripts = resolve;
  });
  await page.route(/\.js($|\?)/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${app.base}${QUICK_TOOL_DEFINITIONS.convert.path}`, { waitUntil: "commit" });
  await page.locator(FILE_INPUT).waitFor({ state: "attached" });
  return { context, page, loadScripts };
}

/** Drops the photo on the page. True when something stopped the browser from opening it. */
function dropPhoto(page: Page) {
  return page.evaluate(
    (bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], "photo.jpg", { type: "image/jpeg" }));
      const event = new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true });
      return !document.body.dispatchEvent(event);
    },
    [...readFileSync(PHOTO)],
  );
}

describe("before a tool page is ready", () => {
  it("keeps the images chosen in its file input", async () => {
    const { context, page, loadScripts } = await openBeforeScripts();
    await page.locator(FILE_INPUT).setInputFiles(PHOTO);
    loadScripts();
    await page.getByRole("button", { name: "Convert 1 image" }).waitFor();
    await context.close();
  });

  it("keeps the images dropped on it, and stays on the page", async () => {
    const { context, page, loadScripts } = await openBeforeScripts();
    expect(await dropPhoto(page)).toBe(true);
    loadScripts();
    await page.getByRole("button", { name: "Convert 1 image" }).waitFor();
    await context.close();
  });

  it("leaves drops alone once a page is ready, so a page that takes no files behaves as before", async () => {
    const page = await app.open("/privacy");
    await page.locator("[data-hydrated]").waitFor();
    expect(await dropPhoto(page)).toBe(false);
    await page.close();
  });
});
