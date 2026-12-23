import { describe, expect, it } from "vite-plus/test";

import { chain, fixtureBytes, noisyPixels, pngInput, run, solidPixels } from "@hexlode/core/testing";
import type { Pipeline } from "@hexlode/format";
import { createPreviewer, type NodePreview } from "#/features/previews/previewer";

const createWorker = () => new Worker(new URL("../preview.worker.ts", import.meta.url), { type: "module" });

/** Decodes what the page would show, with the browser itself. */
async function decodeBlob(blob: Blob) {
  const image = await createImageBitmap(blob);
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
  if (!context) throw new Error("This test needs canvas support.");
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}

const node = (id: string, type: string, settings: Record<string, unknown> = {}) => ({
  id,
  type,
  settings,
  position: { x: 0, y: 0 },
});

/** Nodes joined by `source>target`, or `source:port>target` for a port other than `out`. */
function graph(nodes: Pipeline["nodes"], ...connections: string[]): Pipeline {
  return {
    nodes,
    connections: connections.map((connection, index) => {
      const [from, target] = connection.split(">");
      const [source, sourcePort = "out"] = from.split(":");
      return { id: `c${index}`, source, sourcePort, target };
    }),
  };
}

const byId = (previews: NodePreview[] | null) => new Map((previews ?? []).map((preview) => [preview.nodeId, preview]));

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

  it("reports the focused node before nodes it does not need, and shows it during the render", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.png")]), "photo.png");
    const pipeline = graph(
      [
        node("files", "files"),
        node("side", "resize", { mode: "percent", percent: 75 }),
        node("wanted", "resize", { mode: "percent", percent: 50 }),
        node("out", "output"),
      ],
      "files>side",
      "files>wanted",
      "side>out",
      "wanted>out",
    );
    const reported: string[] = [];
    const during: ReturnType<typeof previewer.view>[] = [];
    const result = await previewer.render(pipeline, {
      focus: "wanted",
      onNode(preview) {
        reported.push(preview.nodeId);
        if (preview.nodeId === "wanted") {
          during.push(previewer.view({ nodeId: "wanted", mode: "output", against: "sample" }));
        }
      },
    });
    expect(reported).toEqual(["files", "wanted", "side", "out"]);
    expect(byId(result).get("wanted")).toMatchObject({ width: 24, height: 16 });
    const shown = await decodeBlob((await during[0])?.image as Blob);
    expect([shown.width, shown.height]).toEqual([24, 16]);
    previewer.dispose();
  });

  it("stops a render when a newer one is asked for, and answers the newer one", async () => {
    const previewer = createPreviewer(createWorker);
    const { bytes } = await pngInput("noise.png", noisyPixels(1024));
    await previewer.setSample(new Blob([new Uint8Array(bytes)]), "noise.png");
    // A long line of steps, so there is a render to stop once its first step is in.
    const steps = (last: number) =>
      chain(
        ...Array.from({ length: 12 }, (): [string, Record<string, unknown>] => ["sharpen-blur", {}]),
        ["resize", { mode: "percent", percent: last }],
      );
    const newer: ReturnType<typeof previewer.render>[] = [];
    const seen: string[] = [];
    const older = await previewer.render(steps(50), {
      onNode({ nodeId }) {
        seen.push(nodeId);
        if (nodeId === "sharpen-blur-1") newer.push(previewer.render(steps(25)));
      },
    });
    expect(older).toBeNull();
    expect(seen).not.toContain("resize-13");
    const result = byId(await newer[0]);
    expect(result.get("resize-13")).toMatchObject({ width: 256, height: 256 });
    // What the stopped render finished is still in the step cache.
    expect(result.get("sharpen-blur-1")?.status).toBe("cached");
    previewer.dispose();
  });

  it("previews both sides of a Filter when its inputs leave by different ports", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.png")]), "photo.png");
    const rules = [{ id: "small", field: "width", operator: "less", pixels: 30 }];
    const result = byId(
      await previewer.render(
        graph(
          [
            node("files", "files"),
            node("half", "resize", { mode: "percent", percent: 50 }),
            node("filter", "filter", { rules }),
            node("matched", "inspect"),
            node("rest", "inspect"),
          ],
          "files>filter",
          "files>half",
          "half>filter",
          "filter:small>matched",
          "filter:else>rest",
        ),
      ),
    );
    expect(result.get("matched")).toMatchObject({ status: "processed", width: 24 });
    expect(result.get("rest")).toMatchObject({ status: "processed", width: 48 });
    previewer.dispose();
  });

  it("gives Output the true size of the file at full size, and scales only what it draws", async () => {
    const previewer = createPreviewer(createWorker);
    const gradient = solidPixels(1600, 800, (x, y) => [x % 256, y % 256, 128, 255]);
    const input = await pngInput("wide.png", gradient);
    const pipeline = chain(["convert", { format: "webp", webp: { quality: 60 } }]);
    await previewer.setSample(new Blob([new Uint8Array(input.bytes)]), input.name, { edge: null });
    const output = byId(await previewer.render(pipeline)).get("out");
    const { files } = await run(pipeline, [input]);
    const [saved] = files("out");
    expect(output).toMatchObject({ format: "webp", width: 1600, height: 800, size: saved.bytes.byteLength });
    previewer.dispose();
  });

  it("shows transparency, and opaque pixels exactly", async () => {
    const previewer = createPreviewer(createWorker);
    const pixels = solidPixels(8, 4, (x, y) => [x * 30, y * 60, 200, 255]);
    const opaque = await pngInput("opaque.png", pixels);
    await previewer.setSample(new Blob([new Uint8Array(opaque.bytes)]), opaque.name);
    const plain = byId(await previewer.render(chain())).get("files-0");
    expect([...(await decodeBlob(plain?.thumbnail as Blob)).data]).toEqual([...pixels.data]);

    const clear = await pngInput(
      "clear.png",
      solidPixels(8, 4, (x) => (x < 4 ? [255, 0, 0, 255] : [0, 0, 0, 0])),
    );
    await previewer.setSample(new Blob([new Uint8Array(clear.bytes)]), clear.name);
    const half = byId(await previewer.render(chain())).get("files-0");
    const { data } = await decodeBlob(half?.thumbnail as Blob);
    expect([data[3], data[7 * 4 + 3]]).toEqual([255, 0]);
    previewer.dispose();
  });

  it("keeps a node's key while its output is the same", async () => {
    const previewer = createPreviewer(createWorker);
    await previewer.setSample(new Blob([await fixtureBytes("photo.jpg")]), "photo.jpg");
    const first = byId(await previewer.render(halfSizeWebp(80)));
    const second = byId(await previewer.render(halfSizeWebp(30)));
    expect(first.get("resize-1")?.key).toBeTruthy();
    expect(second.get("resize-1")?.key).toBe(first.get("resize-1")?.key);
    expect(second.get("convert-2")?.key).not.toBe(first.get("convert-2")?.key);
    previewer.dispose();
  });
});
