/**
 * Exit gate for version 4: a quick tool runs on a fixture image in the production build and
 * offers the result for download. Run `pnpm build` first.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { inspectImageHeader } from "@hexlode/core/image-input";

import {
  FIXTURES,
  type ProductionApp,
  runAndDownload,
  startProductionApp,
  waitForHeading,
  waitForText,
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

  it("says the allowed range at a number outside it, and runs once it is inside", async () => {
    const page = await app.open(QUICK_TOOL_DEFINITIONS.resize.path);
    await waitForHeading(page, QUICK_TOOL_DEFINITIONS.resize.heading);
    await page.locator("input[type=file][accept]").first().setInputFiles(join(FIXTURES, "photo.jpg"));
    // The other modes' fields keep their place unseen, which a search by role leaves out.
    const longestEdge = page.getByRole("spinbutton", { name: "Longest edge" });
    await longestEdge.fill("100000");
    await waitForText(page, "Enter 1 to 16,383.");
    await waitForText(page, "A number in the settings is outside its allowed range.");
    expect(await page.getByRole("button", { name: "Resize 1 image" }).isDisabled()).toBe(true);
    await longestEdge.fill("24");
    const bytes = await runAndDownload(page, "Resize 1 image");
    expect(inspectImageHeader(bytes.slice().buffer)).toMatchObject({ format: "jpeg", width: 24, height: 16 });
    await page.close();
  });

  it("cancels a run while it works and keeps what finished", async () => {
    const page = await app.open(QUICK_TOOL_DEFINITIONS.convert.path);
    // Enough slow work that the run is still going when Cancel is pressed.
    const buffer = readFileSync(join(FIXTURES, "photo-dusk.webp"));
    const files = Array.from({ length: 120 }, (_, index) => ({
      name: `photo-${index}.webp`,
      mimeType: "image/webp",
      buffer,
    }));
    await page.getByRole("radio", { name: "AVIF" }).click();
    await page.locator("input[type=file][accept]").first().setInputFiles(files);
    await page.getByRole("button", { name: "Convert 120 images" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await waitForText(page, "Cancelled. The images that finished can still be downloaded.");
    await page.close();
  });

  it("keeps an image dropped during a run waiting for the next one, and says so", async () => {
    const page = await app.open(QUICK_TOOL_DEFINITIONS.convert.path);
    // Enough slow work that the run is still going when the image is dropped.
    const buffer = readFileSync(join(FIXTURES, "photo-dusk.webp"));
    const files = Array.from({ length: 120 }, (_, index) => ({
      name: `photo-${index}.webp`,
      mimeType: "image/webp",
      buffer,
    }));
    await page.getByRole("radio", { name: "AVIF" }).click();
    await page.locator("input[type=file][accept]").first().setInputFiles(files);
    await page.getByRole("button", { name: "Convert 120 images" }).click();
    await page.getByRole("button", { name: "Cancel" }).waitFor();
    await page.evaluate(
      (bytes) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(bytes)], "late.jpg", { type: "image/jpeg" }));
        document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
      },
      [...readFileSync(join(FIXTURES, "photo.jpg"))],
    );
    await page
      .getByText(/of 120… · 1 image waiting for the next run/)
      .first()
      .waitFor();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page
      .getByText(/can still be downloaded\. 1 image waiting for the next run/)
      .first()
      .waitFor();
    await page.close();
  });

  it("downloads one image of a batch from its own row", async () => {
    const page = await app.open(QUICK_TOOL_DEFINITIONS.convert.path);
    await page
      .locator("input[type=file][accept]")
      .first()
      .setInputFiles([join(FIXTURES, "photo.jpg"), join(FIXTURES, "plain.jpg")]);
    await page.getByRole("button", { name: "Convert 2 images" }).click();
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download photo.jpg" }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toBe("photo.webp");
    const bytes = new Uint8Array(readFileSync(await file.path()));
    expect(inspectImageHeader(bytes.buffer)).toMatchObject({ format: "webp", width: 48, height: 32 });
    await page.close();
  });
});
