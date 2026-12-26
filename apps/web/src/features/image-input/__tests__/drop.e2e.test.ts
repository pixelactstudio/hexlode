/**
 * Folders and files dragged from the computer onto a tool page and onto the Studio canvas, sent
 * through the browser's own drag events so their entries are real. Run `pnpm build` first.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { FIXTURES, type ProductionApp, startProductionApp } from "#/lib/__tests__/production-app";

let app: ProductionApp;
const temporary = mkdtempSync(join(tmpdir(), "hexlode-drop-"));
const trip = join(temporary, "trip");
const notes = join(temporary, "notes.txt");

beforeAll(async () => {
  mkdirSync(join(trip, "sub"), { recursive: true });
  copyFileSync(join(FIXTURES, "photo.jpg"), join(trip, "photo.jpg"));
  copyFileSync(join(FIXTURES, "photo.png"), join(trip, "sub", "inner.png"));
  writeFileSync(join(trip, ".hidden"), "not an image");
  writeFileSync(notes, "not an image");
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(async () => {
  await app?.close();
  rmSync(temporary, { recursive: true, force: true });
});

async function drop(page: Page, target: Locator, paths: string[]) {
  const box = await target.boundingBox();
  if (!box) throw new Error("The drop target is not on the screen.");
  const session = await page.context().newCDPSession(page);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) {
    await session.send("Input.dispatchDragEvent", { type, ...at, data });
  }
}

/** Opens a page with its HTML shown and its scripts held back until `loadScripts`. */
async function openBeforeScripts(path: string) {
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
  await page.goto(`${app.base}${path}`, { waitUntil: "commit" });
  await page.getByText("Drop images here or choose files").waitFor();
  return { context, page, loadScripts };
}

async function openReady(path: string) {
  const page = await app.open(path);
  await page.locator("[data-hydrated]").waitFor();
  return page;
}

describe("a drop from the computer", () => {
  it("adds a folder's images on a tool page, and names the files it refuses", async () => {
    const page = await openReady("/convert");

    await drop(page, page.getByText("Drop images here or choose files"), [trip, notes]);

    await page.getByRole("button", { name: "Convert 2 images" }).waitFor();
    await page.getByRole("list", { name: "Refused files" }).getByText("notes.txt").waitFor();
    expect(await page.getByText(".hidden").count()).toBe(0);
    await page.close();
  });

  it("keeps a folder dropped before the page's scripts have run", async () => {
    const { context, page, loadScripts } = await openBeforeScripts("/convert");
    await drop(page, page.getByText("Drop images here or choose files"), [trip]);
    loadScripts();
    await page.getByRole("button", { name: "Convert 2 images" }).waitFor();
    await context.close();
  });

  it("adds a folder's images on the Studio canvas, and names the files it refuses", async () => {
    const page = await openReady("/studio");

    await drop(page, page.locator(".react-flow__pane"), [trip, notes]);

    await page.getByText("Not added: notes.txt.").waitFor();
    await page.getByRole("button", { name: /^Run/ }).waitFor();
    await page.close();
  });
});
