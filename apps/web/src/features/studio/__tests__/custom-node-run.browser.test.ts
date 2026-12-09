import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { chain, decodeFile, fixtureBytes, unzip } from "@hexlode/core/testing";
import { customNodeModule, INVERT_MANIFEST } from "@hexlode/core/testing/wasm-modules";
import { customNodeManifestSchema } from "@hexlode/format";
import { inspectModuleInWorker } from "@hexlode/host-browser";
import { createCustomNodeLoader } from "#/features/custom-nodes/loader";
import { createStudioSession, type StudioSession } from "#/features/studio/studio-session";

const MANIFEST = customNodeManifestSchema.parse(INVERT_MANIFEST);

let session: StudioSession | undefined;

afterEach(() => {
  session?.dispose();
  session = undefined;
});

async function sha256Of(bytes: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A Studio session whose pipeline converts to PNG, with the invert module spliced in first. */
async function withInvert(created: StudioSession, sha256: string) {
  const { store, runs } = created;
  store.load({ name: "Test", pipeline: chain(["convert", { format: "png" }]) });
  const id = store.addCustomNode({ id: "invert@1.0.0", sha256, manifest: MANIFEST }, { x: 100, y: 0 });
  if (!id) throw new Error("The custom node was not added.");
  expect(store.insertNode("c0", id).status).toBe("ok");
  const bytes = await fixtureBytes("photo.png");
  await runs.addFiles([{ file: new File([bytes], "photo.png"), relativePath: "photo.png" }]);
  // Files are read once the pipeline's custom node module has loaded and been checked in a worker,
  // which takes longer than waitFor's one second on a cold CI runner.
  await vi.waitFor(() => expect(runs.getState().sources).toHaveLength(1), { timeout: 15_000 });
  return id;
}

describe("custom nodes in the Studio", () => {
  it("runs a custom node from the Hub, loaded and checked before the run starts", async () => {
    const bytes = customNodeModule({ label: "studio" });
    const sha256 = await sha256Of(bytes);
    let downloads = 0;
    const loader = createCustomNodeLoader({
      source: {
        load: async () => {
          downloads += 1;
          return bytes;
        },
      },
      inspect: (module) => inspectModuleInWorker(module),
    });
    session = createStudioSession(productRegistry, loader);
    await withInvert(session, sha256);
    expect(session.store.named().requires).toEqual({ customNodes: [{ id: "invert@1.0.0", sha256 }] });

    const result = await session.start();

    expect(result?.status).toBe("complete");
    const [entry] = await unzip(result?.deliveries[0].archive as Blob);
    const output = await decodeFile(entry.bytes);
    const input = await decodeFile(await fixtureBytes("photo.png"));
    expect(output).toMatchObject({ format: "png", width: input.width, height: input.height });
    const expected = input.pixels.data.map((value, index) => (index % 4 === 3 ? value : 255 - value));
    expect([...output.pixels.data]).toEqual([...expected]);
    // The preview and the run share one checked copy of the module.
    expect(downloads).toBe(1);
  });

  it("refuses to run a custom node without a Hub, naming it, before any work starts", async () => {
    const bytes = customNodeModule({ label: "offline" });
    session = createStudioSession(productRegistry);
    await withInvert(session, await sha256Of(bytes));

    const result = await session.start();

    expect(result).toBeUndefined();
    expect(session.runs.getState()).toMatchObject({ running: false });
    expect(session.runs.getState().error).toContain("invert@1.0.0");
    expect(session.runs.getState().error).toContain("not connected");
  });
});
