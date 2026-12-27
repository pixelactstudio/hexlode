import { afterEach, describe, expect, it } from "vite-plus/test";

import { jsquashCodecs } from "@hexlode/core/codecs";
import { inspectImageHeader } from "@hexlode/core/image-input";
import { chain, fixtureBytes } from "@hexlode/core/testing";
import { exportPipelineFile } from "@hexlode/format";

import { ERROR_EVENT, INLINE_PIPELINE_TYPE, PROCESSED_EVENT } from "#/constants";
import { type HexlodeErrorDetail, type DropProcessedDetail, HexlodeDropElement } from "#/index";

/** Narrower than the 48 by 32 pixel photo fixture: Resize shrinks images but does not enlarge them. */
const WIDTH = 24;
/** Smaller than the photo fixture, which is 666 bytes. */
const MAX_FILE_SIZE = "512";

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
      source: { name: "photo.jpg", type: "image/jpeg", size: file.size, file },
    });
  });

  it("shows each file with its picture, its pixels and what it saved", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos" });
    const { file } = await photo();
    await drop.process([file]);
    const textOf = (name: string) => drop.shadowRoot?.querySelector(`[part="${name}"]`)?.textContent;
    const size = drop.files[0]?.size ?? 0;
    expect(textOf("file-detail")).toBe(`${WIDTH} × ${drop.summary[0]?.height}, was ${file.size} bytes`);
    expect(textOf("file-saved")).toBe(`${Math.floor((1 - size / file.size) * 100)}% smaller`);

    const canvas = drop.shadowRoot?.querySelector("canvas");
    await expect.poll(() => canvas?.hidden).toBe(false);
    expect(canvas?.getContext("2d")?.getImageData(44, 44, 1, 1).data[3]).toBe(255);
  });

  it("shows how far a run is, and hides the bar when it ends", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos" });
    const bar = drop.shadowRoot?.querySelector("progress");
    expect(bar?.hidden).toBe(true);
    const done = drop.process([(await photo()).file]);
    expect(bar?.hidden).toBe(false);
    await done;
    expect(bar).toMatchObject({ hidden: true, value: 1, max: 1 });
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

  it("shows the settings the pipeline's tool pins, and runs the images again when one changes", async () => {
    const pinned = exportPipelineFile({
      name: "Resize to WebP",
      pipeline: chain(["resize", { mode: "width", width: WIDTH }], ["convert", { format: "webp" }]),
      tool: { title: "Web photos", pinned: [{ node: "resize-1", setting: "width", label: "Width in pixels" }] },
    });
    const { drop } = mount(pinned, { name: "photos" });
    const { file } = await photo();
    await drop.process([file]);
    const settings = drop.shadowRoot?.querySelector("fieldset");
    const input = settings?.querySelector("input");
    if (!input) throw new Error("The pinned setting has no field.");
    expect(settings?.textContent).toBe("Width in pixels");
    expect(input.value).toBe(String(WIDTH));

    const processed = nextEvent<DropProcessedDetail>(drop, PROCESSED_EVENT);
    input.value = "12";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await processed;
    expect((await decodeWebp(drop.files[0] as File)).width).toBe(12);

    input.value = "0";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(drop.processing).toBe(false);
  });

  it("shows no settings for a pipeline that pins none", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos" });
    await drop.process([(await photo()).file]);
    expect(drop.shadowRoot?.querySelector("fieldset")?.hidden).toBe(true);
  });

  it("refuses a file over max-file-size with an error event", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos", "max-file-size": MAX_FILE_SIZE });
    const { file } = await photo();
    expect(file.size).toBeGreaterThan(Number(MAX_FILE_SIZE));
    const error = nextEvent<HexlodeErrorDetail>(drop, ERROR_EVENT);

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
    const error = nextEvent<HexlodeErrorDetail>(drop, ERROR_EVENT);
    const notes = new File(["just text"], "notes.txt", { type: "text/plain" });

    await expect(drop.process([notes])).rejects.toMatchObject({ code: "file_type" });
    expect((await error).detail.code).toBe("file_type");
  });

  it("refuses a file whose contents are not an image, whatever its name says", async () => {
    const { drop } = mount(RESIZE_TO_WEBP, { name: "photos" });
    const error = nextEvent<HexlodeErrorDetail>(drop, ERROR_EVENT);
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
    const error = nextEvent<HexlodeErrorDetail>(document.body, ERROR_EVENT);

    const { drop } = mount(broken, { name: "photos" });

    const { detail } = await error;
    expect(detail.code).toBe("pipeline_invalid");
    expect(detail.message).toContain("no-such-node");
    const { file } = await photo();
    await expect(drop.process([file])).rejects.toMatchObject({ code: "pipeline_invalid" });
  });

  it("reports text that is not a pipeline file", async () => {
    const error = nextEvent<HexlodeErrorDetail>(document.body, ERROR_EVENT);

    mount("{ this is not json", { name: "photos" });

    expect((await error).detail.code).toBe("pipeline_invalid");
  });

  it("refuses pipelines with node types Hexlode does not have", async () => {
    const error = nextEvent<HexlodeErrorDetail>(document.body, ERROR_EVENT);

    mount(exportPipelineFile({ name: "Unknown", pipeline: chain(["sparkle", {}]) }), { name: "photos" });

    expect((await error).detail.code).toBe("pipeline_invalid");
  });
});
