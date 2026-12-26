/**
 * Exit gate for version 4: the Studio runs a small pipeline on a fixture image in the production
 * build. The pipeline arrives the way people share one: a link, opened in the Studio. Run
 * `pnpm build` first.
 */
import { join } from "node:path";
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { inspectImageHeader } from "@hexlode/core/image-input";
import { exportPipelineFile, pipelineLinkUrl, type NamedPipeline } from "@hexlode/format";

import {
  download,
  FIXTURES,
  type ProductionApp,
  readStoredZip,
  startProductionApp,
} from "#/lib/__tests__/production-app";
import { quickToolPipeline } from "#/features/quick-tools/tools";

/** Files, a quarter turn and Output. */
const QUARTER_TURN: NamedPipeline = {
  name: "Quarter turn",
  pipeline: quickToolPipeline("rotate", { auto: false, rotate: 90, flipHorizontal: false, flipVertical: false }),
};

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

async function saveInBrowser(page: Page) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save in this browser" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
}

const addNode = (page: Page, node: string) => page.getByRole("button", { name: node, exact: true }).click();

describe("the Studio", () => {
  it("starts with Files and Output, and puts a node picked in the library between them", async () => {
    const page = await app.open("/studio");
    // Another test's unsaved pipeline would be offered over the canvas.
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
    await node("files").waitFor();
    await node("output").waitFor();

    await page.getByRole("button", { name: "Resize", exact: true }).click();
    await node("resize-1").waitFor();
    await page.locator('.react-flow__edge[data-id="files-out-resize-1"]').waitFor({ state: "attached" });
    await page.locator('.react-flow__edge[data-id="resize-1-out-output"]').waitFor({ state: "attached" });
    await page.close();
  });

  it("deletes a duplicated node, also after a shortcut key's release went missing", async () => {
    const page = await app.open("/studio");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.locator('.react-flow__node[data-id="output"]').waitFor();
    await page.getByRole("button", { name: "Resize", exact: true }).click();
    const nodes = page.locator(".react-flow__node");
    await expect.poll(() => nodes.count()).toBe(3);
    await page.locator('.react-flow__node[data-id="resize-1"]').click();

    // Ctrl+D without the D coming back up, as some systems report shortcuts.
    await page.keyboard.down("Control");
    await page.keyboard.down("d");
    await page.keyboard.up("Control");
    await expect.poll(() => nodes.count()).toBe(4);
    await page.keyboard.press("Delete");
    await expect.poll(() => nodes.count()).toBe(3);
    await page.close();
  });

  it("runs a pipeline on a photo and offers the result for download", async () => {
    const link = new URL(await pipelineLinkUrl(app.base, QUARTER_TURN));
    const page = await app.open(`${link.pathname}${link.hash}`);
    await page.getByRole("button", { name: "Open in the Studio" }).click();
    await page.waitForURL(/\/studio/);
    // The linked pipeline is on the canvas: Files, the Rotate step and Output.
    const files = page.locator('.react-flow__node[data-id="files"]');
    await files.waitFor();
    await page.locator('.react-flow__node[data-id="step"]').waitFor();
    await page.locator('.react-flow__node[data-id="output"]').waitFor();

    // Selecting the Files node shows where to add images.
    await files.click();
    await page.locator('input[type=file][accept^="image/"]').first().setInputFiles(join(FIXTURES, "photo.jpg"));

    const run = page.getByRole("button", { name: "Run", exact: true });
    await expect.poll(() => run.isEnabled(), { timeout: 60_000 }).toBe(true);
    await run.click();
    // Output delivers a ZIP in the Studio, even of one file. photo.jpg is 48 × 32; a quarter turn
    // makes it 32 × 48.
    const entries = readStoredZip(await download(page));
    expect(entries).toHaveLength(1);
    const [photo] = entries;
    expect(inspectImageHeader(photo.bytes.slice().buffer)).toMatchObject({ format: "jpeg", width: 32, height: 48 });
    await page.close();
  });

  it("refuses a pipeline file without a Files node, and says why", async () => {
    const page = await app.open("/studio");
    await page.locator('.react-flow__node[data-id="output"]').waitFor();
    const file = exportPipelineFile({
      name: "No input",
      pipeline: { nodes: [{ id: "output", type: "output", settings: {}, position: { x: 0, y: 0 } }], connections: [] },
    });
    await page
      .locator('input[type=file][accept*=".hexlode"]')
      .setInputFiles({ name: "no-input.hexlode", mimeType: "application/json", buffer: Buffer.from(file) });
    await page.getByText("This pipeline has no Files node", { exact: false }).first().waitFor();
    await page.close();
  });

  it("asks before saving over what another tab saved", async () => {
    const first = await app.open("/studio");
    await first.evaluate(() => localStorage.clear());
    await first.reload();
    await first.locator('.react-flow__node[data-id="output"]').waitFor();
    await addNode(first, "Resize");
    await saveInBrowser(first);
    await first.waitForURL(/pipeline=/);

    const url = new URL(first.url());
    const second = await app.open(`${url.pathname}${url.search}`);
    await second.locator('.react-flow__node[data-id="resize-1"]').waitFor();
    await addNode(first, "Crop");
    await saveInBrowser(first);
    await addNode(second, "Adjust");
    await saveInBrowser(second);
    await second.getByRole("button", { name: "Save as a copy" }).click();

    const stored = () =>
      second.evaluate(() =>
        (JSON.parse(localStorage.getItem("hexlode:pipelines") ?? "[]") as { pipeline: { nodes: { type: string }[] } }[])
          .map(({ pipeline }) => pipeline.nodes.map((node) => node.type))
          .map((types) => [types.includes("crop"), types.includes("adjust")]),
      );
    await expect.poll(stored).toEqual([
      [true, false],
      [false, true],
    ]);
    await first.close();
    await second.close();
  });
});

