import { describe, expect, it } from "vite-plus/test";

import { captionFacts } from "#/features/tool-workspace/caption";

const MEBIBYTE = 1024 * 1024;
const before = { format: "jpeg", width: 4000, height: 3000, size: 4.2 * MEBIBYTE };

describe("the stage's caption", () => {
  it("leads with the file size when the dimensions stay", () => {
    expect(captionFacts(before, { format: "webp", width: 4000, height: 3000, size: 1.1 * MEBIBYTE })).toEqual([
      { id: "size", text: "4.2 MB → 1.1 MB", change: "−74%", tone: "smaller" },
      { id: "dimensions", text: "4000 × 3000" },
      { id: "format", text: "JPEG → WebP" },
    ]);
  });

  it("leads with new dimensions", () => {
    const facts = captionFacts(before, { format: "jpeg", width: 1920, height: 1440, size: 5 * MEBIBYTE });
    expect(facts.map((fact) => fact.text)).toEqual(["4000 × 3000 → 1920 × 1440", "4.2 MB → 5.0 MB", "JPEG"]);
    expect(facts[1]).toMatchObject({ change: "+19%", tone: "larger" });
  });

  it("says when a size is an estimate", () => {
    const [size] = captionFacts(before, { ...before, size: 1.1 * MEBIBYTE, approximate: true });
    expect(size.text).toBe("4.2 MB → about 1.1 MB");
  });

  it("shows the original alone until there is a result, without a change", () => {
    expect(captionFacts(before, null)).toEqual([
      { id: "size", text: "4.2 MB" },
      { id: "dimensions", text: "4000 × 3000" },
      { id: "format", text: "JPEG" },
    ]);
  });
});
