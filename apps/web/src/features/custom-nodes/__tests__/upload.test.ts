import { describe, expect, it } from "vite-plus/test";

import { MAX_CUSTOM_NODE_MODULE_BYTES } from "@hexlode/core/custom-nodes";
import { ApiError } from "#/features/api/errors";
import { moduleFileProblem, uploadErrorCode, uploadErrorMessage } from "#/features/custom-nodes/upload";

describe("moduleFileProblem", () => {
  it("accepts a WebAssembly module within the limit", () => {
    expect(moduleFileProblem({ name: "Invert.WASM", size: 1024 })).toBeNull();
    expect(moduleFileProblem({ name: "invert.wasm", size: MAX_CUSTOM_NODE_MODULE_BYTES })).toBeNull();
  });

  it("refuses other files, empty files and files over the limit before sending them", () => {
    expect(moduleFileProblem({ name: "invert.js", size: 10 })).toMatch(/\.wasm/);
    expect(moduleFileProblem({ name: "invert.wasm", size: 0 })).toMatch(/empty/);
    expect(moduleFileProblem({ name: "invert.wasm", size: MAX_CUSTOM_NODE_MODULE_BYTES + 1 })).toMatch(/4 MB/);
  });
});

describe("uploadErrorMessage", () => {
  it("says which check an invalid module failed", () => {
    const error = new ApiError({
      status: 400,
      code: "INVALID_MODULE",
      message: "The module was refused.",
      details: { code: "has_imports" },
    });
    expect(uploadErrorMessage(error)).toEqual({
      title: "Invalid module",
      description: "The module imports something from its host. Custom nodes may not import anything.",
    });
  });

  it("falls back to the API’s message for a check it does not know", () => {
    const error = new ApiError({
      status: 400,
      code: "INVALID_MODULE",
      message: "The module was refused.",
      details: { code: "something_new" },
    });
    expect(uploadErrorMessage(error)).toEqual({ title: "Invalid module", description: "The module was refused." });
  });

  it("names a module that is too large or published already", () => {
    expect(
      uploadErrorMessage(new ApiError({ status: 413, code: "PAYLOAD_TOO_LARGE", message: "Too large." })).title,
    ).toBe("Too large");
    expect(uploadErrorMessage(new ApiError({ status: 409, code: "NODE_EXISTS", message: "Exists." })).title).toBe(
      "Already on the Hub",
    );
  });

  it("explains a memory without a declared maximum", () => {
    const error = new ApiError({
      status: 400,
      code: "INVALID_MODULE",
      message: "The module was refused.",
      details: { code: "out_of_memory" },
    });
    expect(uploadErrorMessage(error).description).toMatch(/declare a memory maximum of at most 512 MB/);
  });

  it("tells a full account, a used-up day and a busy server apart from a module that is too large", () => {
    expect(
      uploadErrorMessage(
        new ApiError({
          status: 413,
          code: "NODE_STORAGE_FULL",
          message: "Your custom nodes may take up at most 67108864 bytes together",
        }),
      ),
    ).toEqual({ title: "No room left", description: "Your custom nodes may take up at most 67108864 bytes together" });
    expect(
      uploadErrorMessage(
        new ApiError({
          status: 429,
          code: "NODE_QUOTA_EXCEEDED",
          message: "You have uploaded today’s 20 custom nodes",
        }),
      ),
    ).toEqual({ title: "Daily limit reached", description: "You have uploaded today’s 20 custom nodes" });
    expect(uploadErrorMessage(new ApiError({ status: 503, code: "NODE_CHECKS_BUSY", message: "Busy." }))).toEqual({
      title: "Try again shortly",
      description: "Busy.",
    });
  });

  it("asks to sign in again, and passes other failures on as they are", () => {
    expect(uploadErrorMessage(new ApiError({ status: 401, code: "UNAUTHORIZED", message: "No." })).title).toBe(
      "Not signed in",
    );
    expect(uploadErrorMessage(new ApiError({ status: 503, code: "UNAVAILABLE", message: "Down." }))).toEqual({
      title: "Not published",
      description: "Down.",
    });
  });
});

describe("uploadErrorCode", () => {
  it("counts an invalid module by the check it failed", () => {
    const error = new ApiError({
      status: 400,
      code: "INVALID_MODULE",
      message: "The module was refused.",
      details: { code: "has_imports" },
    });
    expect(uploadErrorCode(error)).toBe("has_imports");
  });

  it("falls back to the API code for other failures and for checks it does not know", () => {
    expect(uploadErrorCode(new ApiError({ status: 409, code: "NODE_EXISTS", message: "Exists" }))).toBe("node_exists");
    expect(
      uploadErrorCode(
        new ApiError({ status: 400, code: "INVALID_MODULE", message: "No", details: { code: "Soft glow.wasm" } }),
      ),
    ).toBe("invalid_module");
  });
});
