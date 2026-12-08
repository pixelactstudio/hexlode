import { describe, expect, it } from "vite-plus/test";

import { chain } from "@hexlode/core/testing";
import { inputPreview, readout, viewKind } from "#/features/studio/viewer-readout";

const image = (size?: number) => ({
  status: "processed" as const,
  format: "webp",
  width: 1024,
  height: 683,
  size,
});

describe("viewer readout", () => {
  it("names the format, the dimensions and the size change against the input", () => {
    expect(readout(image(188_416), 495_000)).toEqual({
      format: "WebP",
      dimensions: "1024 × 683",
      size: "−62% · 184.0 KB",
      change: "smaller",
    });
    expect(readout(image(600_000), 495_000)).toMatchObject({
      size: "+21% · 585.9 KB",
      change: "larger",
    });
  });

  it("gives the size alone when the input size is not known", () => {
    expect(readout(image(188_416), undefined)).toMatchObject({ size: "184.0 KB", change: null });
  });

  it("says when the size is only known at Output", () => {
    expect(readout(image(undefined), 495_000)).toMatchObject({
      size: "Size set at Output",
      change: null,
    });
  });

  it("finds the closest node before this one whose size is known", () => {
    const pipeline = chain(["resize", {}], ["convert", {}]);
    const previews = {
      "files-0": { size: 495_000 },
      "resize-1": { size: undefined },
      "convert-2": { size: 188_416 },
    };
    expect(inputPreview(pipeline, previews, "convert-2")?.size).toBe(495_000);
    expect(inputPreview(pipeline, previews, "resize-1")?.size).toBe(495_000);
    expect(inputPreview(pipeline, previews, "files-0")).toBeUndefined();
  });

  it("shows images as images, data as text and documents as facts", () => {
    expect(viewKind(image(1))).toBe("image");
    expect(viewKind({ ...image(1), width: undefined, format: "json", text: "{}" })).toBe("text");
    expect(viewKind({ status: "processed", format: "pdf", size: 10 })).toBe("document");
    expect(viewKind({ status: "skipped" })).toBe("none");
  });
});
