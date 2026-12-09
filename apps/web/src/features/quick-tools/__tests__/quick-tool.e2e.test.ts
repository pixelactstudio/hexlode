/**
 * Exit gate for version 4: a quick tool runs on a fixture image in the production build and
 * offers the result for download. Run `pnpm build` first.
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
import { QUICK_TOOL_DEFINITIONS } from "#/features/quick-tools/tools";

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

describe("a quick tool", () => {
  it("converts a photo and offers the converted file for download", async () => {
    const page = await app.open(QUICK_TOOL_DEFINITIONS.convert.path);
    await waitForHeading(page, QUICK_TOOL_DEFINITIONS.convert.heading);
    await page.locator("input[type=file][accept]").first().setInputFiles(join(FIXTURES, "photo.jpg"));

    // photo.jpg is a 48 × 32 JPEG; Convert makes WebP by default.
    const bytes = await runAndDownload(page, "Convert 1 image");
    expect(inspectImageHeader(bytes.slice().buffer)).toMatchObject({ format: "webp", width: 48, height: 32 });
    await page.close();
  });
});
