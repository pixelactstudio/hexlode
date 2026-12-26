import { describe, expect, it } from "vite-plus/test";
import { failureCode, faultOf } from "../fault.ts";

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

describe("failureCode", () => {
  it("names the kind of failure, and nothing of its message", () => {
    const named = (name: string, code?: string) => Object.assign(new Error("holiday.jpg broke"), { name, code });
    expect(failureCode(named("DecodeError"))).toBe("decode_error");
    expect(failureCode(named("CodecLoadError"))).toBe("codec_load_error");
    expect(failureCode(named("ImageValidationError", "unsupported_format"))).toBe("unsupported_format");
    expect(failureCode(named("RangeError", "holiday.jpg"))).toBe("range_error");
    expect(failureCode(new Error("holiday.jpg broke"))).toBe("item_error");
    expect(failureCode(named("holiday.jpg"))).toBe("item_error");
    expect(failureCode("holiday.jpg")).toBe("item_error");
  });
});
