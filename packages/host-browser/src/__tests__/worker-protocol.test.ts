import { describe, expect, it } from "vite-plus/test";
import { workerRequestSchema, workerResponseSchema } from "#/worker-protocol";

describe("worker protocol", () => {
  it("accepts a source request carrying a file and rejects one without", () => {
    const request = {
      type: "source",
      taskId: "t1",
      source: {
        index: 0,
        key: "k",
        meta: { kind: "image", format: "png", name: "a.png", source: { size: 1, format: "png" } },
        file: new Blob([new Uint8Array(1)]),
      },
    };
    expect(workerRequestSchema.safeParse(request).success).toBe(true);
    expect(workerRequestSchema.safeParse({ ...request, source: { ...request.source, file: "a.png" } }).success).toBe(
      false,
    );
  });

  it("accepts an encode for another worker only with settings and pixels that match their size", () => {
    const encode = {
      type: "encode",
      workId: "w1",
      settings: { format: "jpeg", options: { quality: 90 } },
      pixels: { data: new Uint8ClampedArray(2 * 3 * 4), width: 2, height: 3 },
    };
    for (const schema of [workerRequestSchema, workerResponseSchema]) {
      expect(schema.safeParse(encode).success).toBe(true);
      expect(schema.safeParse({ ...encode, pixels: { ...encode.pixels, width: 4 } }).success).toBe(false);
      expect(schema.safeParse({ ...encode, settings: { format: "bmp", options: {} } }).success).toBe(false);
    }
  });

  it("keeps the mark of a result that is made again instead of stored", () => {
    const meta = { kind: "image", format: "png", name: "a.png", source: { size: 1, format: "png" } };
    const output = { port: "out", key: "k", meta, reusesInput: false, rebuild: true };
    const message = { type: "cache-stored", key: "k", bytes: 1, entry: { nodeType: "pad", outputs: [output] } };
    expect(workerResponseSchema.parse(message)).toEqual(message);
  });

  it("rejects malformed worker responses", () => {
    expect(workerResponseSchema.safeParse({ type: "cache-stored", key: "k", bytes: -1, entry: {} }).success).toBe(
      false,
    );
    expect(workerResponseSchema.safeParse({ type: "done" }).success).toBe(false);
  });
});
