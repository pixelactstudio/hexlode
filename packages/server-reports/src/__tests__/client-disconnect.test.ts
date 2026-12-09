import { describe, expect, it } from "vite-plus/test";

import { isClientDisconnect } from "../client-disconnect";

describe("isClientDisconnect", () => {
  it("recognises the abort when a browser disconnects before its request is read", () => {
    expect(isClientDisconnect(new DOMException("This operation was aborted", "AbortError"))).toBe(true);
  });

  it("recognises an error whose cause is that abort", () => {
    const aborted = new DOMException("This operation was aborted", "AbortError");
    expect(isClientDisconnect(Object.assign(new Error("Request failed"), { cause: aborted }))).toBe(true);
  });

  it("keeps every other error, and stops following a chain of causes that loops", () => {
    expect(isClientDisconnect(new TypeError("x is undefined"))).toBe(false);
    expect(isClientDisconnect(undefined)).toBe(false);
    expect(isClientDisconnect("AbortError")).toBe(false);
    const looping = new Error("a");
    (looping as { cause?: unknown }).cause = looping;
    expect(isClientDisconnect(looping)).toBe(false);
  });
});
