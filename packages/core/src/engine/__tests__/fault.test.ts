import { describe, expect, it } from "vite-plus/test";
import { faultOf } from "../fault.ts";

describe("faultOf", () => {
  it("keeps what a bug or a broken browser says about itself", () => {
    const bug = new TypeError("x is undefined");
    expect(faultOf(bug)).toEqual({ name: "TypeError", message: "x is undefined", stack: bug.stack });
    expect(faultOf(new DOMException("No room left.", "QuotaExceededError"))).toMatchObject({
      name: "QuotaExceededError",
    });
  });

  it("leaves out expected failures, and errors that quote their input", () => {
    expect(faultOf(new Error("Corrupt image"))).toBeUndefined();
    expect(faultOf(new SyntaxError('Unexpected token in "my secret text"'))).toBeUndefined();
    expect(faultOf("broken")).toBeUndefined();
    expect(faultOf(null)).toBeUndefined();
  });
});
