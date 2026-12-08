/**
 * Exit gate for version 4: a tool link, a pipeline link whose file has a `tool` block, opens in
 * tool mode with the settings it pins, and runs with them. Run `pnpm build` first.
 */
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { inspectImageHeader } from "@hexlode/core/image-input";
import { type NamedPipeline, pipelineLinkUrl } from "@hexlode/format";

import {
  FIXTURES,
  type ProductionApp,
  runAndDownload,
  startProductionApp,
  waitForHeading,
} from "#/lib/__tests__/production-app";
import { QUICK_TOOL_DEFINITIONS, quickToolPipeline } from "#/features/quick-tools/tools";

/** Resize to a longest edge of 24 px, with that size pinned for the person using the tool. */
const THUMBNAILS: NamedPipeline = {
  name: "Thumbnails",
  pipeline: quickToolPipeline("resize", { ...QUICK_TOOL_DEFINITIONS.resize.defaults, longestEdge: 24 }),
  tool: {
    title: "Tiny thumbnails",
    description: "Shrinks photos to thumbnails.",
    pinned: [{ node: "step", setting: "longestEdge", label: "Thumbnail size" }],
  },
};

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

describe("a tool link", () => {
  it("opens in tool mode with the pinned setting at its value, and runs with it", async () => {
    const link = new URL(await pipelineLinkUrl(app.base, THUMBNAILS));
    const page = await app.open(`${link.pathname}${link.hash}`);

    await waitForHeading(page, "Tiny thumbnails");
    await page.getByText("Shrinks photos to thumbnails.").first().waitFor();
    // Tool mode shows the pinned setting under its label, not the pipeline's steps.
    const size = page.getByLabel("Thumbnail size");
    await size.waitFor();
    expect(await size.inputValue()).toBe("24");

    await page.locator("input[type=file][accept]").first().setInputFiles(join(FIXTURES, "photo.jpg"));
    // photo.jpg is 48 × 32, so a longest edge of 24 makes 24 × 16.
    const bytes = await runAndDownload(page, "Run on 1 image");
    expect(inspectImageHeader(bytes.slice().buffer)).toMatchObject({ format: "jpeg", width: 24, height: 16 });
    await page.close();
  });
});
