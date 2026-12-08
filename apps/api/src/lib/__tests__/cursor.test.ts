import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { containsPattern, decodeCursor, encodeCursor } from "../cursor";
import { BadRequestError } from "../errors";

const Schema = z.object({ c: z.string(), i: z.number() }).strict();

describe("cursors", () => {
  it("round-trip through base64url", () => {
    const cursor = encodeCursor({ c: "2026-12-09 10:00:00.123456+00", i: 3 });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor, Schema)).toEqual({ c: "2026-12-09 10:00:00.123456+00", i: 3 });
  });

  it("reject garbage and cursors of another shape", () => {
    expect(() => decodeCursor("%%%", Schema)).toThrow(BadRequestError);
    expect(() => decodeCursor(encodeCursor({ c: "x" }), Schema)).toThrow(BadRequestError);
    expect(() => decodeCursor(encodeCursor({ c: "x", i: 1, extra: true }), Schema)).toThrow(BadRequestError);
  });
});

describe("containsPattern", () => {
  it("escapes LIKE wildcards so they match literally", () => {
    expect(containsPattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
  });
});
