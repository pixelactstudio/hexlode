import { describe, expect, it } from "vite-plus/test";

import { jsquashCodecs } from "@hexlode/core/codecs";
import { chain, fixtureBytes, pngInput, solidPixels } from "@hexlode/core/testing";
import { createPreviewer } from "#/features/previews/previewer";

const createWorker = () => new Worker(new URL("../preview.worker.ts", import.meta.url), { type: "module" });

async function decodeBlob(blob: Blob) {
  return jsquashCodecs.decode("png", new Uint8Array(await blob.arrayBuffer()));
}

/** Half size, then WebP at this quality, then Compare. */
function halfSizeWebp(quality: number) {
  return chain(
    ["resize", { mode: "percent", percent: 50 }],
    ["convert", { format: "webp", webp: { quality } }],
    ["compare"],
  );
}

describe("live previews", () => {
  it("renders every node for the sample and rerenders only what changed", async () => {
    const previewer = createPreviewer(createWorker);
    const bytes = await fixtureBytes("photo.jpg");
    expect(await previewer.setSample(new Blob([bytes]), "photo.jpg")).toEqual({
      name: "photo.jpg",
      width: 48,
      height: 32,
      format: "jpeg",
    });
    const first = (await previewer.render(halfSizeWebp(80))) ?? [];
    const byNode = new Map(first.map((preview) => [preview.nodeId, preview]));
    expect(byNode.get("resize-1")).toMatchObject({ status: "processed", width: 24, height: 16 });
    expect(byNode.get("convert-2")).toMatchObject({ status: "processed", format: "webp" });
    const thumbnail = await decodeBlob(byNode.get("convert-2")?.thumbnail as Blob);
    expect([thumbnail.width, thumbnail.height]).toEqual([24, 16]);
    expect(byNode.get("compare-3")).toMatchObject({ status: "processed", width: 24 });

    const second = (await previewer.render(halfSizeWebp(30))) ?? [];
    const again = new Map(second.map((preview) => [preview.nodeId, preview]));
    expect(again.get("resize-1")?.status).toBe("cached");
    expect(again.get("convert-2")?.status).toBe("processed");
    previewer.dispose();
  });

  it("previews a HEIC sample upright", async () => {
    const previewer = createPreviewer(createWorker);
    const bytes = await fixtureBytes("oriented.heic");
    expect(await previewer.setSample(new Blob([bytes]), "oriented.heic")).toEqual({
      name: "oriented.heic",
      width: 32,
      height: 48,
      format: "heic",
    });
    const result = (await previewer.render(chain(["crop", { aspect: "1:1" }]))) ?? [];
    const crop = result.find((preview) => preview.nodeId === "crop-1");
    expect(crop).toMatchObject({ status: "processed", width: 32, height: 32 });
    const thumbnail = await decodeBlob(crop?.thumbnail as Blob);
    expect([thumbnail.width, thumbnail.height]).toEqual([32, 32]);
    previewer.dispose();
  });

  it("shows why a node did not receive the sample", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.jpg")]), "photo.jpg");
    const result = (await previewer.render(chain(["optimize-png"]))) ?? [];
    expect(result.find((preview) => preview.nodeId === "optimize-png-1")?.status).toBe("skipped");
    previewer.dispose();
  });

  it("keeps only the latest of several quick requests", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.png")]), "photo.png");
    const results = await Promise.all([
      previewer.render(chain(["resize", { mode: "percent", percent: 90 }])),
      previewer.render(chain(["resize", { mode: "percent", percent: 80 }])),
      previewer.render(chain(["resize", { mode: "percent", percent: 50 }])),
    ]);
    expect(results.at(-1)?.find((preview) => preview.nodeId === "resize-1")?.width).toBe(24);
    expect(results.slice(0, -1).filter((result) => result !== null).length).toBeLessThanOrEqual(1);
    previewer.dispose();
  });

  it("shows the text of data a node makes, and a thumbnail when it also makes images", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.png")]), "photo.png");
    const palette = (await previewer.render(chain(["palette", { count: 2, format: "css" }]))) ?? [];
    const colours = palette.find((preview) => preview.nodeId === "palette-1");
    expect(colours).toMatchObject({ status: "processed", format: "text" });
    expect(colours?.thumbnail).toBeUndefined();
    expect(colours?.text).toContain("--photo-1:");
    const set = (await previewer.render(chain(["responsive-set", { widths: [24] }]))) ?? [];
    const responsive = set.find((preview) => preview.nodeId === "responsive-set-1");
    expect(responsive).toMatchObject({ format: "webp", width: 24, height: 16 });
    expect(responsive?.thumbnail).toBeInstanceOf(Blob);
    expect(responsive?.text).toContain("srcset=");
    previewer.dispose();
  });

  it("shows one node at the full sample size, with what it is compared against", async () => {
    const previewer = createPreviewer(createWorker);
    const gradient = solidPixels(1600, 800, (x, y) => [x % 256, y % 256, 128, 255]);
    const { bytes } = await pngInput("wide.png", gradient);
    await previewer.setSample(new Blob([new Uint8Array(bytes)]), "wide.png");
    const pipeline = chain(["resize", { mode: "percent", percent: 50 }]);
    await previewer.render(pipeline);

    const sample = await previewer.view({ nodeId: "files-0", mode: "output", against: "sample" });
    const shown = await decodeBlob(sample?.image as Blob);
    expect([shown.width, shown.height]).toEqual([1024, 512]);

    const resized = await previewer.view({ nodeId: "resize-1", mode: "compare", against: "input" });
    const image = await decodeBlob(resized?.image as Blob);
    const reference = await decodeBlob(resized?.reference as Blob);
    expect([image.width, image.height]).toEqual([512, 256]);
    expect([reference.width, reference.height]).toEqual([1024, 512]);
    expect(resized?.diff).toBeUndefined();
    previewer.dispose();
  });

  it("shows where a node changed the pixels, and nothing where it did not", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.png")]), "photo.png");
    await previewer.render(chain(["inspect"], ["convert", { format: "webp", webp: { quality: 20 } }]));

    const unchanged = await previewer.view({ nodeId: "inspect-1", mode: "diff", against: "input" });
    expect(unchanged).toMatchObject({ changed: 0, total: 48 * 32 });
    const still = await decodeBlob(unchanged?.diff as Blob);
    expect(still.data.every((value) => value === 0)).toBe(true);

    const encoded = await previewer.view({ nodeId: "convert-2", mode: "diff", against: "sample" });
    expect(encoded?.changed).toBeGreaterThan(0);
    const marked = await decodeBlob(encoded?.diff as Blob);
    expect([marked.width, marked.height]).toEqual([48, 32]);
    expect(marked.data.some((value, index) => index % 4 === 3 && value === 255)).toBe(true);
    previewer.dispose();
  });

  it("says when a node has no image to show", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.jpg")]), "photo.jpg");
    await previewer.render(chain(["optimize-png"]));
    const skipped = await previewer.view({
      nodeId: "optimize-png-1",
      mode: "output",
      against: "sample",
    });
    expect(skipped?.image).toBeUndefined();
    expect(skipped?.error).toBeTruthy();
    previewer.dispose();
  });

  it("previews combining nodes on the sample", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.png")]), "photo.png");
    const result = (await previewer.render(chain(["images-to-pdf"]))) ?? [];
    expect(result.find((preview) => preview.nodeId === "images-to-pdf-1")).toMatchObject({
      status: "processed",
      format: "pdf",
    });
    previewer.dispose();
  });
});
