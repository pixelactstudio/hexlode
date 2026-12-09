import { describe, expect, it } from "vite-plus/test";

import { diffPixels } from "#/features/previews/diff";

const pixels = (values: number[][], width: number) => ({
  data: new Uint8ClampedArray(values.flat()),
  width,
  height: values.length / width,
});

describe("pixel diff", () => {
  it("leaves unchanged pixels fully transparent and counts nothing", () => {
    const image = pixels(
      [
        [10, 20, 30, 255],
        [200, 100, 50, 255],
      ],
      2,
    );
    const diff = diffPixels(
      image,
      pixels(
        [
          [10, 20, 30, 255],
          [200, 100, 50, 255],
        ],
        2,
      ),
    );
    expect([...diff.pixels.data]).toEqual(Array.from({ length: 8 }, () => 0));
    expect(diff).toMatchObject({ changed: 0, total: 2, max: 0 });
  });

  it("makes even a difference of one level clearly visible", () => {
    const diff = diffPixels(
      pixels(
        [
          [10, 20, 30, 255],
          [0, 0, 0, 255],
        ],
        2,
      ),
      pixels(
        [
          [11, 20, 30, 255],
          [255, 255, 255, 255],
        ],
        2,
      ),
    );
    expect(diff).toMatchObject({ changed: 2, total: 2, max: 255 });
    const [small, large] = [diff.pixels.data.slice(0, 4), diff.pixels.data.slice(4, 8)];
    expect(small[3]).toBeGreaterThanOrEqual(64);
    expect(small[0]).toBeGreaterThan(200);
    // A larger difference is brighter and more opaque, so lossy noise does not hide the image.
    expect(large[1]).toBeGreaterThan(small[1]);
    expect(large[3]).toBe(255);
    expect(small[3]).toBeLessThan(128);
  });

  it("counts a change in transparency", () => {
    const diff = diffPixels(pixels([[0, 0, 0, 0]], 1), pixels([[0, 0, 0, 255]], 1));
    expect(diff.changed).toBe(1);
  });

  it("refuses images of different sizes", () => {
    expect(() =>
      diffPixels(
        pixels([[0, 0, 0, 0]], 1),
        pixels(
          [
            [0, 0, 0, 0],
            [0, 0, 0, 0],
          ],
          2,
        ),
      ),
    ).toThrow();
  });
});
