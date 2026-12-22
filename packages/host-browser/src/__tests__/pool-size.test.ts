import { describe, expect, it } from "vite-plus/test";

import { choosePoolSize, writesJxl } from "#/pool-size";

describe("choosePoolSize", () => {
  it("uses the cores but leaves one for the page", () => {
    expect(choosePoolSize({ cores: 8, deviceMemoryGb: 8, largestDecodeBytes: 1_000_000, writesJxl: false })).toBe(7);
  });

  it("uses fewer workers when large items would not fit in memory", () => {
    // 12 MP decodes to 48 MB; a worker may need five times that.
    expect(choosePoolSize({ cores: 16, deviceMemoryGb: 2, largestDecodeBytes: 48_000_000, writesJxl: false })).toBe(4);
  });

  it("uses fewer workers still when the run writes JPEG XL, whose encoder needs far more memory", () => {
    expect(choosePoolSize({ cores: 16, deviceMemoryGb: 8, largestDecodeBytes: 48_000_000, writesJxl: true })).toBe(3);
  });

  it("knows a run writes JPEG XL from a node's settings or an input that keeps its format", () => {
    const pipeline = (settings: Record<string, unknown>) => ({
      nodes: [{ id: "a", type: "convert", settings, position: { x: 0, y: 0 } }],
      connections: [],
    });
    expect(writesJxl(pipeline({ format: "jxl" }), ["jpeg"])).toBe(true);
    expect(writesJxl(pipeline({ formats: ["webp", "jxl"] }), ["jpeg"])).toBe(true);
    expect(writesJxl(pipeline({ format: "original" }), ["jpeg", "jxl"])).toBe(true);
    expect(writesJxl(pipeline({ format: "webp", jxl: { effort: 7 } }), ["jpeg"])).toBe(false);
  });

  it("always keeps at least one worker", () => {
    expect(choosePoolSize({ cores: 1, deviceMemoryGb: 0.5, largestDecodeBytes: 400_000_000, writesJxl: false })).toBe(
      1,
    );
  });
});
