import { afterEach, describe, expect, it } from "vite-plus/test";

import { chain, decodeFile, fixtureBytes } from "@hexlode/core/testing";
import { productRegistry } from "@hexlode/core/nodes";
import { deliveryFile } from "#/features/runs/delivery-files";
import { resultRows } from "#/features/runs/results-table";
import { createRunController, type RunController } from "#/features/runs/run-controller";
import { chooseResults, outputResults } from "#/features/runs/run-results";

async function input(name: string, bytes?: Uint8Array<ArrayBuffer>) {
  const content = bytes ?? (await fixtureBytes(name));
  return { file: new File([content], name, { lastModified: 1 }), relativePath: name };
}

let controller: RunController | undefined;

afterEach(() => {
  controller?.dispose();
  controller = undefined;
});

describe("run results", () => {
  it("lists what a Studio run saved, with real sizes, and why other files did not make it", async () => {
    // The Studio creates its controller without naming an Output node.
    controller = createRunController({ registry: productRegistry, surface: "studio" });
    await controller.setPipeline(chain(["convert", { format: "png" }]));
    await controller.addFiles([
      await input("photo.jpg"),
      await input("malformed.jpg"),
      await input("plain.jpg"),
      await input("notes.txt", new TextEncoder().encode("not an image")),
    ]);
    const result = await controller.start();
    expect(result?.status).toBe("complete");
    const state = controller.getState();

    // Rows of the whole run show the files that reached Output as done.
    expect(resultRows(state).map(({ name, status }) => [name, status])).toEqual([
      ["photo.jpg", "done"],
      ["malformed.jpg", "failed"],
      ["plain.jpg", "done"],
      ["notes.txt", "refused"],
    ]);

    const results = outputResults(state, "out");
    expect(results.map(({ name, status }) => [name, status])).toEqual([
      ["photo.png", "done"],
      ["malformed.jpg", "failed"],
      ["plain.png", "done"],
      ["notes.txt", "refused"],
    ]);
    const delivery = state.stats.deliveries.out;
    for (const done of results.filter((row) => row.status === "done")) {
      const file = await deliveryFile(delivery, done.place as number);
      const bytes = new Uint8Array(await (file as Blob).arrayBuffer());
      expect(bytes.byteLength).toBe(done.after);
      const source = state.sources.find((item) => item.key === done.sourceKey);
      expect(done.before).toBe(source?.meta.size);
      expect(done.saved).toBe((done.before as number) - bytes.byteLength);
      expect(await decodeFile(bytes)).toMatchObject({
        format: "png",
        width: source?.meta.width,
        height: source?.meta.height,
      });
    }
    const failures = chooseResults(results, { filter: "failed", order: "files" });
    expect(failures.map((row) => row.name)).toEqual(["malformed.jpg", "notes.txt"]);
    for (const failure of failures) expect(failure.detail.length).toBeGreaterThan(5);
  });
});
