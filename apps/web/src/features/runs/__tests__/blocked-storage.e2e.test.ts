/**
 * With the site's storage blocked, the tools and the Studio still run, and saving says why it
 * cannot. Run `pnpm build` first.
 */
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import {
  download,
  FIXTURES,
  type ProductionApp,
  readStoredZip,
  runAndDownload,
  startProductionApp,
} from "#/lib/__tests__/production-app";

/** What Chromium does to a page when cookies are blocked. Runs in the page, so it uses nothing from here. */
function blockStorage() {
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- this function's text runs in the page.
  const deny = () => {
    throw new DOMException("denied", "SecurityError");
  };
  const refuse = async () => deny();
  for (const key of ["localStorage", "sessionStorage", "indexedDB"]) {
    Object.defineProperty(window, key, { get: deny, configurable: true });
  }
  Object.defineProperty(document, "cookie", { get: deny, set: deny, configurable: true });
  navigator.storage.getDirectory = refuse;
  navigator.locks.request = refuse;
  navigator.locks.query = refuse;
  caches.open = refuse;
}

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
  await app.context.addInitScript(blockStorage);
});

afterAll(() => app?.close());

describe("with storage blocked", () => {
  it.each(["/", "/docs/sdk", "/autopilot"])("shows %s", async (path) => {
    const page = await app.open(path);
    await page.getByRole("heading", { level: 1 }).waitFor();
    expect(await page.getByText("Something went wrong").count()).toBe(0);
    await page.close();
  });

  it("converts an image", async () => {
    const page = await app.open("/convert");
    await page.locator("input[type=file][accept]").first().setInputFiles(join(FIXTURES, "photo.jpg"));
    const webp = await runAndDownload(page, "Convert 1 image");
    expect(new TextDecoder().decode(webp.subarray(8, 12))).toBe("WEBP");
    await page.close();
  });

  it("runs in the Studio, and says why it cannot save", async () => {
    const page = await app.open("/studio");
    await page.getByRole("button", { name: "Resize", exact: true }).click();
    await page.locator('.react-flow__node[data-id="files"]').click();
    await page.locator('input[type=file][accept^="image/"]').first().setInputFiles(join(FIXTURES, "photo.jpg"));
    const run = page.getByRole("button", { name: "Run", exact: true });
    await expect.poll(() => run.isEnabled(), { timeout: 60_000 }).toBe(true);
    await run.click();
    expect(readStoredZip(await download(page))).toHaveLength(1);

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("menuitem", { name: "Save in this browser" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("This browser blocks storage", { exact: false }).first().waitFor();
    await page.close();
  });
});
