import { afterEach, describe, expect, it } from "vite-plus/test";

import { jsquashCodecs } from "@hexlode/core/codecs";
import { inspectImageHeader } from "@hexlode/core/image-input";
import { chain, fixtureBytes } from "@hexlode/core/testing";
import { exportPipelineFile, type Pipeline } from "@hexlode/format";

import { ERROR_EVENT, INLINE_PIPELINE_TYPE, PROCESSED_EVENT } from "#/constants";
import { type DropErrorDetail, type DropProcessedDetail, HexlodeDropElement } from "#/index";

/** Narrower than the 48 by 32 pixel photo fixture: Resize shrinks images but does not enlarge them. */
const WIDTH = 24;
/** Smaller than the photo fixture, which is 666 bytes. */
const MAX_FILE_SIZE = "512";
const CUSTOM_SHA256 = "a".repeat(64);

/** Resize to WIDTH pixels wide, then Convert to WebP. */
const RESIZE_TO_WEBP = exportPipelineFile({
  name: "Resize to WebP",
  pipeline: chain(["resize", { mode: "width", width: WIDTH }], ["convert", { format: "webp" }]),
});

function mount(pipelineText: string, attributes: Record<string, string> = {}) {
  const form = document.createElement("form");
  const drop = document.createElement("hexlode-drop");
  for (const [name, value] of Object.entries(attributes)) drop.setAttribute(name, value);
  const script = document.createElement("script");
  script.type = INLINE_PIPELINE_TYPE;
  script.textContent = pipelineText;
  drop.append(script);
  form.append(drop);
  document.body.append(form);
  return { form, drop };
}

function nextEvent<T>(target: EventTarget, type: string) {
  return new Promise<CustomEvent<T>>((resolve) => {
    target.addEventListener(type, (event) => resolve(event as CustomEvent<T>), { once: true });
  });
}

async function photo() {
  const bytes = await fixtureBytes("photo.jpg");
  const { width, height } = inspectImageHeader(bytes.buffer, "image/jpeg");
  return { file: new File([bytes], "photo.jpg", { type: "image/jpeg" }), width, height };
}

async function decodeWebp(file: File) {
  return jsquashCodecs.decode("webp", new Uint8Array(await file.arrayBuffer()));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("<hexlode-drop>", () => {
  it("is defined by importing the package", () => {
    expect(customElements.get("hexlode-drop")).toBe(HexlodeDropElement);
    expect(document.createElement("hexlode-drop")).toBeInstanceOf(HexlodeDropElement);
  });

  it("runs the pipeline on the device and holds the processed files", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos" });
    const { file, width, height } = await photo();
    expect(width).toBeGreaterThan(WIDTH);
    const processed = nextEvent<DropProcessedDetail>(drop, PROCESSED_EVENT);

    const files = await drop.process([file]);

    expect(files).toHaveLength(1);
    expect(drop.files).toHaveLength(1);
    const [output] = drop.files;
    expect(output?.name).toBe("photo.webp");
    expect(output?.type).toBe("image/webp");
    const pixels = await decodeWebp(output as File);
    expect(pixels.width).toBe(WIDTH);
    expect(Math.abs(pixels.height - (height * WIDTH) / width)).toBeLessThanOrEqual(1);

    const { detail } = await processed;
    expect(detail.files).toHaveLength(1);
    expect(detail.summary[0]).toMatchObject({
      name: "photo.webp",
      type: "image/webp",
      size: output?.size,
      width: WIDTH,
      height: pixels.height,
      source: { name: "photo.jpg", type: "image/jpeg", size: file.size },
    });
  });

  it("submits the processed files with its form, not the originals", async () => {
    const { form, drop } = mount(RESIZE_TO_WEBP, { name: "photos", required: "" });
    const { file } = await photo();

    expect(drop.validity.valueMissing).toBe(true);
    expect(form.checkValidity()).toBe(false);
    expect(new FormData(form).getAll("photos")).toEqual([]);

    await drop.process([file]);

    expect(form.checkValidity()).toBe(true);
    const submitted = new FormData(form).getAll("photos");
    expect(submitted).toHaveLength(1);
    const [value] = submitted;
    expect(value).toBeInstanceOf(File);
    const sent = value as File;
    expect(sent.name).toBe("photo.webp");
    expect(sent.type).toBe("image/webp");
    expect(sent.size).toBe(drop.files[0]?.size);
    expect(sent.size).not.toBe(file.size);
    expect((await decodeWebp(sent)).width).toBe(WIDTH);

    drop.clear();
    expect(new FormData(form).getAll("photos")).toEqual([]);
    expect(form.checkValidity()).toBe(false);
  });

  it("refuses a file over max-file-size with an error event", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos", "max-file-size": MAX_FILE_SIZE });
    const { file } = await photo();
    expect(file.size).toBeGreaterThan(Number(MAX_FILE_SIZE));
    const error = nextEvent<DropErrorDetail>(drop, ERROR_EVENT);

    await expect(drop.process([file])).rejects.toMatchObject({ code: "file_too_large" });

    const { detail } = await error;
    expect(detail.code).toBe("file_too_large");
    expect(detail.message).toContain("photo.jpg");
    expect(drop.files).toEqual([]);
  });

  it("refuses more files than max-files", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { multiple: "", "max-files": "1" });
    const { file } = await photo();

    await expect(drop.process([file, file])).rejects.toMatchObject({ code: "too_many_files" });
  });

  it("refuses a file that is not an accepted type", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos" });
    const error = nextEvent<DropErrorDetail>(drop, ERROR_EVENT);
    const notes = new File(["just text"], "notes.txt", { type: "text/plain" });

    await expect(drop.process([notes])).rejects.toMatchObject({ code: "file_type" });
    expect((await error).detail.code).toBe("file_type");
  });

  it("refuses a file whose contents are not an image, whatever its name says", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos" });
    const error = nextEvent<DropErrorDetail>(drop, ERROR_EVENT);
    const fake = new File(["not a picture at all"], "fake.png", { type: "image/png" });

    await expect(drop.process([fake])).rejects.toMatchObject({ code: "file_type" });
    expect((await error).detail.code).toBe("file_type");
    expect(drop.files).toEqual([]);
  });

  it("reports a pipeline the format does not accept as soon as it is connected", async () => {
    const broken = JSON.stringify({
      format: "hexlode-pipeline",
      version: 2,
      name: "Broken",
      pipeline: {
        nodes: [{ id: "a", type: "no-such-node", settings: {}, position: { x: 0, y: 0 } }],
        connections: [],
      },
    });
    const error = nextEvent<DropErrorDetail>(document.body, ERROR_EVENT);

    const { drop } = mount(broken, { name: "photos" });

    const { detail } = await error;
    expect(detail.code).toBe("pipeline_invalid");
    expect(detail.message).toContain("no-such-node");
    const { file } = await photo();
    await expect(drop.process([file])).rejects.toMatchObject({ code: "pipeline_invalid" });
  });

  it("reports text that is not a pipeline file", async () => {
    const error = nextEvent<DropErrorDetail>(document.body, ERROR_EVENT);

    mount("{ this is not json", { name: "photos" });

    expect((await error).detail.code).toBe("pipeline_invalid");
  });

  it("refuses pipelines with custom nodes", async () => {
    const pipeline: Pipeline = chain([`custom:${CUSTOM_SHA256}`, {}]);
    const file = exportPipelineFile({
      name: "Custom",
      pipeline,
      requires: { customNodes: [{ id: "example/invert", sha256: CUSTOM_SHA256 }] },
    });
    const error = nextEvent<DropErrorDetail>(document.body, ERROR_EVENT);

    mount(file, { name: "photos" });

    expect((await error).detail.code).toBe("custom_nodes_unsupported");
  });
});
