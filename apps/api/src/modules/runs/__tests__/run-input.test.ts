import { describe, expect, it } from "vite-plus/test";

import { PIPELINE_FILE_MAX_BYTES } from "@hexlode/api-contract/constants";
import { RUN_FILE_MAX_BYTES, RUN_TOTAL_MAX_BYTES } from "@hexlode/api-contract/runs/runs.constants";

import { AppError } from "../../../lib/errors";
import { checkRunFiles, isSafeFileName, pipelineNodeTypes, readPipelineText } from "../run-input";
import { pipelineText } from "./runs-fixtures";

/** Only the name and size are read before the bytes, so tests need not allocate whole images. */
function sized(name: string, size: number) {
  return { name, size } as File;
}

function codeOf(action: () => unknown) {
  try {
    action();
  } catch (error) {
    if (error instanceof AppError) return { status: error.status, code: error.code, details: error.details };
    throw error;
  }
  return null;
}

describe("isSafeFileName", () => {
  it("takes plain names and relative folders", () => {
    for (const name of ["photo.jpg", "trip/beach.png", "a b.webp", "ünïcode.png"]) {
      expect(isSafeFileName(name), name).toBe(true);
    }
  });

  it("refuses empty, absolute, escaping, control and over-long names", () => {
    for (const name of [
      "",
      "/etc/passwd",
      "../a.png",
      "a/../../b.png",
      "a//b.png",
      "./a.png",
      "a\\b.png",
      "a\u0000.png",
      "a\n.png",
      "é".repeat(128),
    ]) {
      expect(isSafeFileName(name), JSON.stringify(name)).toBe(false);
    }
  });
});

describe("checkRunFiles", () => {
  it("refuses an image over the per-file limit with 413", () => {
    expect(codeOf(() => checkRunFiles([sized("a.png", RUN_FILE_MAX_BYTES + 1)]))).toMatchObject({
      status: 413,
      code: "FILE_TOO_LARGE",
    });
  });

  it("refuses images that together pass the total limit", () => {
    const count = Math.floor(RUN_TOTAL_MAX_BYTES / RUN_FILE_MAX_BYTES) + 1;
    const files = Array.from({ length: count }, (_, index) => sized(`${index}.png`, RUN_FILE_MAX_BYTES));
    expect(codeOf(() => checkRunFiles(files))).toMatchObject({ status: 413, code: "INPUT_TOO_LARGE" });
  });

  it("refuses unsafe names and passes files within the limits", () => {
    expect(codeOf(() => checkRunFiles([sized("ok.png", 1), sized("../x.png", 1)]))).toMatchObject({
      status: 400,
      code: "INVALID_FILE_NAME",
    });
    expect(codeOf(() => checkRunFiles([sized("ok.png", 10), sized("trip/b.jpg", 10)]))).toBeNull();
  });
});

describe("readPipelineText", () => {
  it("reads a file part or text, and refuses either over the pipeline limit", async () => {
    const text = pipelineText();
    expect(await readPipelineText(new File([text], "p.hexlode"))).toBe(text);
    expect(await readPipelineText(text)).toBe(text);
    const large = "x".repeat(PIPELINE_FILE_MAX_BYTES + 1);
    await expect(readPipelineText(new File([large], "p.hexlode"))).rejects.toMatchObject({
      status: 413,
      code: "PIPELINE_TOO_LARGE",
    });
    await expect(readPipelineText(large)).rejects.toMatchObject({ status: 413, code: "PIPELINE_TOO_LARGE" });
  });
});

describe("pipelineNodeTypes", () => {
  it("lists each node type once, in node order", () => {
    expect(pipelineNodeTypes(pipelineText())).toEqual(["files", "resize", "convert", "output"]);
  });

  it("answers 400 with the format's reason for a file that is not a pipeline", () => {
    expect(codeOf(() => pipelineNodeTypes("not json"))).toEqual({
      status: 400,
      code: "INVALID_PIPELINE",
      details: { reason: "not_pipeline_file" },
    });
  });
});
