/**
 * No indexable page or tool page is wider than a narrow phone, empty or with an image added.
 * Run `pnpm build` first.
 */
import { join } from "node:path";
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { pipelineLinkUrl } from "@hexlode/format";

import { DOC_PATHS } from "#/features/docs/paths";
import { GUIDE_PATHS } from "#/features/guides/paths";
import { SEO_PAGES } from "#/features/seo/constants";
import { QUICK_TOOL_DEFINITIONS, quickToolPipeline } from "#/features/quick-tools/tools";
import { FIXTURES, type ProductionApp, startProductionApp } from "#/lib/__tests__/production-app";

const PHONE = { width: 360, height: 780 };

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

/** How many pixels the page scrolls sideways. */
function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** A shared tool that shows a quick tool's settings. */
async function sharedToolPath() {
  const pipeline = quickToolPipeline("resize", { ...QUICK_TOOL_DEFINITIONS.resize.defaults, mode: "box" });
  const link = new URL(await pipelineLinkUrl("https://example.test", { name: "Phone", pipeline, tool: undefined }));
  return `${link.pathname}${link.hash}`;
}

async function expectToFit(path: string) {
  const page = await app.open(path);
  await page.setViewportSize(PHONE);
  await page.getByRole("heading").first().waitFor();
  // The page opens at desktop width, and its layout takes a moment to follow the smaller screen.
  await expect.poll(() => overflow(page), { message: "empty", timeout: 5000 }).toBe(0);
  const input = page.locator("input[type=file][multiple][accept]").first();
  if ((await input.count()) > 0) {
    await input.setInputFiles(join(FIXTURES, "photo.jpg"));
    await page.getByRole("region", { name: "Images" }).waitFor();
    await expect.poll(() => overflow(page), { message: "with an image", timeout: 5000 }).toBe(0);
  }
  await page.close();
}

describe("on a narrow phone", () => {
  it.each([...new Set([...Object.values(SEO_PAGES).map(({ path }) => path), ...DOC_PATHS, ...GUIDE_PATHS])])(
    "is no wider than the screen: %s",
    async (path) => {
      await expectToFit(path);
    },
  );

  it("is no wider than the screen on a shared tool", async () => {
    await expectToFit(await sharedToolPath());
  });
});
