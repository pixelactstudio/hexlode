import { unzip } from "@hexlode/core/testing";
import { downloadZip } from "client-zip";
import { describe, expect, it } from "vite-plus/test";

import { deliveryFile, zipDeliveries } from "#/features/runs/delivery-files";

const text = (value: string) => new TextEncoder().encode(value);

async function zipOf(entries: { name: string; bytes: Uint8Array }[]) {
  return downloadZip(entries.map(({ name, bytes }) => ({ name, input: bytes, lastModified: new Date(0) }))).blob();
}

describe("delivery files", () => {
  it("packs every Output's files into one ZIP with a folder each, however many there are", async () => {
    const deliveries = await Promise.all(
      Array.from({ length: 15 }, async (_, index) => ({
        nodeId: `output-${index}`,
        bytes: 0,
        files: [{ name: "photo.png", size: 1 }],
        archive: new File([await zipOf([{ name: "photo.png", bytes: new Uint8Array([index]) }])], "web.zip"),
      })),
    );
    const entries = await unzip(await zipDeliveries(deliveries));
    expect(entries.map(({ name }) => name)).toEqual(
      deliveries.map((_, index) => `web${index === 0 ? "" : `-${index + 1}`}/photo.png`),
    );
    expect(entries.map(({ bytes }) => bytes[0])).toEqual(deliveries.map((_, index) => index));
  });

  it("reads one file of a delivered ZIP without reading the others", async () => {
    const entries = [
      { name: "a.png", bytes: text("first file") },
      { name: "trip/été.webp", bytes: text("the second, a little longer") },
      { name: "c.jpg", bytes: new Uint8Array(70_000).fill(7) },
    ];
    const archive = await zipOf(entries);
    const delivery = {
      nodeId: "out",
      bytes: 0,
      files: entries.map(({ name, bytes }) => ({ name, size: bytes.byteLength })),
      archive,
    };
    for (const [place, entry] of entries.entries()) {
      const file = await deliveryFile(delivery, place);
      expect(new Uint8Array(await (file as Blob).arrayBuffer())).toEqual(entry.bytes);
    }
    expect(await deliveryFile(delivery, 3)).toBeUndefined();
  });

  it("gives a single file delivered as itself, and nothing for a folder", async () => {
    const only = new File([text("just me")], "photo.webp");
    const single = { nodeId: "out", bytes: 7, files: [{ name: "photo.webp", size: 7 }] };
    expect(await deliveryFile({ ...single, archive: only }, 0)).toBe(only);
    expect(await deliveryFile(single, 0)).toBeUndefined();
  });
});
