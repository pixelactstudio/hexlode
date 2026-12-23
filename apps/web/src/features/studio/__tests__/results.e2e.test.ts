/**
 * The results drawer in the production build: one photo saved twice, each result opened large and
 * downloaded on its own. Run `pnpm build` first.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { inspectImageHeader } from "@hexlode/core/image-input";
import { type NamedPipeline, pipelineLinkUrl } from "@hexlode/format";

import { FIXTURES, type ProductionApp, readStoredZip, startProductionApp } from "#/lib/__tests__/production-app";
import { quickToolPipeline } from "#/features/quick-tools/tools";

const turn = quickToolPipeline("rotate", { auto: false, rotate: 90, flipHorizontal: false, flipVertical: false });

/** Two paths into one Output: a quarter turn that keeps JPEG, and a conversion to WebP. */
const TWO_PATHS: NamedPipeline = {
  name: "Two paths",
  pipeline: {
    nodes: [...turn.nodes, { id: "webp", type: "convert", settings: { format: "webp" }, position: { x: 280, y: 160 } }],
    connections: [
      ...turn.connections,
      { id: "files-webp", source: "files", sourcePort: "out", target: "webp" },
      { id: "webp-output", source: "webp", sourcePort: "out", target: "output" },
    ],
  },
};

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

/** Presses a button that downloads a file and returns its name and bytes. */
async function downloadFrom(page: Page, button: Locator) {
  const downloaded = page.waitForEvent("download");
  await button.click();
  const file = await downloaded;
  return { name: file.suggestedFilename(), bytes: new Uint8Array(readFileSync(await file.path())) };
}

describe("the Studio's results", () => {
  it("opens a result, steps to the next one and downloads each on its own", async () => {
    const link = new URL(await pipelineLinkUrl(app.base, TWO_PATHS));
    const page = await app.open(`${link.pathname}${link.hash}`);
    await page.getByRole("button", { name: "Open in the Studio" }).click();
    await page.waitForURL(/\/studio/);
    const files = page.locator('.react-flow__node[data-id="files"]');
    await files.click();
    await page.locator('input[type=file][accept^="image/"]').first().setInputFiles(join(FIXTURES, "photo.jpg"));
    const run = page.getByRole("button", { name: "Run", exact: true });
    await expect.poll(() => run.isEnabled(), { timeout: 60_000 }).toBe(true);
    await run.click();

    // photo.jpg is 48 × 32. The turned JPEG is 32 × 48; the WebP keeps the shape.
    const results = page.getByRole("region", { name: "Results" });
    const archive = await downloadFrom(page, results.getByRole("button", { name: "Download all" }));
    const saved = new Map(readStoredZip(archive.bytes).map((entry) => [entry.name, entry.bytes]));
    expect([...saved.keys()]).toEqual(["photo.jpg", "photo.webp"]);

    await results.getByRole("img", { name: "photo.jpg", exact: true }).click();
    const dialog = page.getByRole("dialog");
    const download = dialog.getByRole("button", { name: "Download", exact: true });
    await dialog.getByRole("heading", { name: "photo.jpg" }).waitFor();
    await dialog.getByText("1 of 2").waitFor();
    await dialog.getByRole("button", { name: "Next result" }).click();
    await dialog.getByRole("heading", { name: "photo.webp" }).waitFor();
    // The same shape as the source, so the two can be split.
    await dialog.getByRole("radio", { name: "Split" }).waitFor();
    const webp = await downloadFrom(page, download);
    expect(webp).toEqual({ name: "photo.webp", bytes: saved.get("photo.webp") });
    expect(inspectImageHeader(webp.bytes.slice().buffer)).toMatchObject({ format: "webp", width: 48, height: 32 });

    await page.keyboard.press("ArrowLeft");
    await dialog.getByRole("heading", { name: "photo.jpg" }).waitFor();
    // Turned on its side: before and after, never a split.
    await dialog.getByRole("img", { name: "photo.jpg, large" }).waitFor();
    await dialog.getByRole("radio", { name: "Before" }).waitFor();
    expect(await dialog.getByRole("radio", { name: "Split" }).count()).toBe(0);
    const jpeg = await downloadFrom(page, download);
    expect(jpeg).toEqual({ name: "photo.jpg", bytes: saved.get("photo.jpg") });
    expect(inspectImageHeader(jpeg.bytes.slice().buffer)).toMatchObject({ format: "jpeg", width: 32, height: 48 });

    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.close();
  });
});
