/**
 * A tool page shows what the tool does to an added image before anything runs. Run `pnpm build`
 * first.
 */
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { FIXTURES, type ProductionApp, startProductionApp } from "#/lib/__tests__/production-app";

let app: ProductionApp;

beforeAll(async () => {
  app = await startProductionApp(async () => {}, { installServiceWorker: false });
});

afterAll(() => app?.close());

async function openWithPhoto(path: string, photo = "photo.jpg") {
  const page = await app.open(path);
  await page.locator("input[type=file][accept]").first().setInputFiles(join(FIXTURES, photo));
  return page;
}

describe("a tool page with an image", () => {
  it("compares before and after, and the size follows the quality without a run", async () => {
    // Compress keeps an image that would grow, as the smallest fixtures would.
    const page = await openWithPhoto("/compress", "photo-dawn.webp");
    await page.getByRole("slider", { name: "Compare split" }).waitFor();
    await page.getByRole("img", { name: "photo-dawn.webp after" }).waitFor();
    const facts = page.getByRole("group", { name: "Before and after" });
    await facts.getByText("%").waitFor();
    const before = await facts.innerText();

    await page.getByRole("slider", { name: "Quality" }).press("Home");
    await expect.poll(() => facts.innerText(), { timeout: 30_000 }).not.toBe(before);
    expect(await facts.innerText()).toMatch(/→.*−\d+%/s);

    // Nothing ran, and the run button is on the screen without scrolling.
    expect(await page.getByRole("button", { name: "Download", exact: true }).count()).toBe(0);
    const run = await page.getByRole("button", { name: "Compress 1 image" }).boundingBox();
    expect((run?.y ?? 900) + (run?.height ?? 0)).toBeLessThanOrEqual(900);
    await page.close();
  });

  it("switches between before and after once the shape changes", async () => {
    const page = await openWithPhoto("/rotate");
    await page.getByRole("slider", { name: "Compare split" }).waitFor();
    await page.getByRole("radio", { name: "90°" }).click();
    await page.getByRole("radio", { name: "Before" }).click();
    await page.getByRole("img", { name: "photo.jpg", exact: true }).waitFor();
    expect(await page.getByRole("slider", { name: "Compare split" }).count()).toBe(0);
    await page.getByText("48 × 32 → 32 × 48").waitFor();
    await page.close();
  });

  it("frames what a crop keeps and lists what stripping removes", async () => {
    const crop = await openWithPhoto("/crop");
    await crop.getByRole("img", { name: "The crop keeps 32 × 32 pixels" }).waitFor();
    await crop.getByRole("button", { name: "Shape 16:9" }).click();
    await crop.getByRole("img", { name: "The crop keeps 48 × 27 pixels" }).waitFor();
    await crop.close();

    const strip = await openWithPhoto("/strip-metadata");
    await strip.getByText("5 of 5 removed with this setting.").waitFor();
    await strip.getByText("Only location", { exact: true }).click();
    await strip.getByText("1 of 5 removed with this setting.").waitFor();
    await strip.close();
  });

  it("keeps the keyboard on the next step, from the images to the run to the download", async () => {
    const page = await openWithPhoto("/convert");
    const focused = () => page.evaluate(() => document.activeElement?.textContent);
    await expect.poll(focused).toBe("Convert 1 image");
    await page.keyboard.press("Enter");
    await expect.poll(focused, { timeout: 30_000 }).toBe("Download");
    await page.close();
  });

  it("says when a run could not do what was asked", async () => {
    const page = await openWithPhoto("/compress", "photo-dawn.webp");
    await page.getByRole("radio", { name: "File size" }).click();
    await page.getByLabel("Largest size").fill("1");
    await page.getByLabel("Largest size").press("Enter");
    await page.getByRole("button", { name: "Compress 1 image" }).click();
    await page.getByRole("button", { name: "Download", exact: true }).waitFor();
    await page.getByText("photo-dawn.webp could not be made smaller than", { exact: false }).waitFor();
    await page.close();
  });

  it("cuts pasted text to what the setting holds", async () => {
    const page = await openWithPhoto("/tools/watermark-photos");
    const text = page.getByRole("textbox", { name: "Text" });
    await text.fill("z".repeat(300));
    await expect.poll(async () => (await text.inputValue()).length).toBe(200);
    await page.close();
  });
});
