/**
 * `<hexlode-drop>`: a drop zone and file picker that runs a Hexlode pipeline on the visitor's
 * device and becomes a form field holding the files the pipeline wrote. A plain `<form>` then
 * uploads the processed files instead of the originals.
 */
import { type NamedPipeline, NODE_CATALOGUE, type Pipeline, toolFields, withPinnedValue } from "@hexlode/format";

import {
  DEFAULT_ACCEPT,
  DEFAULT_LABEL,
  ERROR_EVENT,
  INLINE_PIPELINE_TYPES,
  PROCESSED_EVENT,
  PROCESSING_EVENT,
} from "#/constants";
import { element } from "#/dom";
import { HexlodeError, toHexlodeError } from "#/errors";
import { outputFiles } from "#/output-files";
import { loadPipeline, type PipelineSource, pipelineText } from "#/pipeline-source";
import { pinnedControls } from "#/setting-controls";
import { STYLES } from "#/styles";
import { drawThumbnail } from "#/thumbnail";
import type {
  DropFileSummary,
  DropProcessedDetail,
  DropProcessingDetail,
  HexlodeErrorDetail,
  PipelineFile,
} from "#/types";
import { checkFiles, describeBytes, parseByteSize, parseMaxFiles } from "#/validators";
import { WorkerClient } from "#/worker-client";

const OBSERVED_ATTRIBUTES = [
  "pipeline",
  "name",
  "accept",
  "multiple",
  "max-files",
  "max-file-size",
  "required",
  "disabled",
  "label",
] as const;

/** Properties a page may set before the element is defined, which upgrading would hide. */
const UPGRADED_PROPERTIES = [
  "pipeline",
  "name",
  "accept",
  "multiple",
  "maxFiles",
  "maxFileSize",
  "required",
  "disabled",
  "label",
] as const;

const BUSY_MESSAGE = "Wait until the images are processed.";
const MISSING_MESSAGE = "Add an image.";

/** Lets the module load where there is no DOM, as when a page is rendered on a server. */
const ElementBase = typeof HTMLElement === "undefined" ? (Object as unknown as typeof HTMLElement) : HTMLElement;

let styleSheet: CSSStyleSheet | undefined;

/** One stylesheet shared by every instance, or a style element where browsers cannot adopt one. */
function applyStyles(root: ShadowRoot) {
  if ("adoptedStyleSheets" in root && typeof CSSStyleSheet === "function") {
    try {
      styleSheet ??= new CSSStyleSheet();
      if (styleSheet.cssRules.length === 0) styleSheet.replaceSync(STYLES);
      root.adoptedStyleSheets = [styleSheet];
      return;
    } catch {
      // Falls through to a style element.
    }
  }
  const style = document.createElement("style");
  style.textContent = STYLES;
  root.append(style);
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/** A piece of a file's row, styled and reached by the same name. */
function line(part: string, text: string) {
  const span = element("span", { class: part, part });
  span.textContent = text;
  return span;
}

/** "1600 × 1067, was 4.8 MB". */
function describeFile({ width, height, source }: DropFileSummary) {
  return [width && height ? `${width} × ${height}` : "", source ? `was ${describeBytes(source.size)}` : ""]
    .filter(Boolean)
    .join(", ");
}

/** "88% smaller", or nothing for a file that did not shrink or came from several. */
function describeSaving({ size, source }: DropFileSummary) {
  const percent = source ? Math.floor((1 - size / source.size) * 100) : 0;
  return percent > 0 ? `${percent}% smaller` : "";
}

export class HexlodeDropElement extends ElementBase {
  static readonly formAssociated = true;

  static get observedAttributes() {
    return [...OBSERVED_ATTRIBUTES];
  }

  readonly #internals: ElementInternals;
  readonly #zone: HTMLDivElement;
  readonly #input: HTMLInputElement;
  readonly #button: HTMLButtonElement;
  /** Holds the button text shown when the page slots none in. */
  readonly #labelSlot: HTMLSlotElement;
  readonly #hintSlot: HTMLSlotElement;
  readonly #settings: HTMLFieldSetElement;
  readonly #progress: HTMLProgressElement;
  readonly #list: HTMLUListElement;
  readonly #status: HTMLParagraphElement;
  readonly #error: HTMLParagraphElement;
  /** The parts that also carry the element's states as part names. */
  readonly #statefulParts: HTMLElement[];

  #files: File[] = [];
  /** The images behind the value, run again when a pinned setting changes. */
  #sources: File[] = [];
  #summary: DropFileSummary[] = [];
  #busy = false;
  #formDisabled = false;
  /** Counts calls to `process` and `clear`, so a superseded run does not change the value. */
  #generation = 0;
  #pipeline: { key: string; promise: Promise<NamedPipeline> } | undefined;
  /** The loaded pipeline with the values its pinned settings have now. */
  #current: { named: NamedPipeline; pipeline: Pipeline } | undefined;
  /** The pipeline source last loaded on its own, whatever the outcome. */
  #preparedKey: string | undefined;
  #pipelineController: AbortController | undefined;
  #client: WorkerClient | undefined;
  #observer: MutationObserver | undefined;

  constructor() {
    super();
    this.#internals = this.attachInternals();
    this.#internals.role = "group";
    const root = this.attachShadow({ mode: "open", delegatesFocus: true });
    applyStyles(root);

    this.#input = element("input", {
      type: "file",
      class: "input",
      part: "input",
      tabindex: "-1",
      "aria-hidden": "true",
    });
    this.#button = element("button", {
      type: "button",
      class: "button",
      part: "button",
      "aria-describedby": "hint",
    });
    this.#labelSlot = element("slot", { name: "label" });
    this.#button.append(this.#labelSlot);
    this.#hintSlot = element("slot", { name: "hint" });
    const hint = element("p", { id: "hint", class: "hint", part: "hint" }, this.#hintSlot);
    this.#settings = element("fieldset", { class: "settings", part: "settings", "aria-label": "Settings" });
    this.#settings.hidden = true;
    // Only the element's own input event, sent when its value changes, may reach the page.
    this.#settings.addEventListener("input", (event) => event.stopPropagation());
    // The status line says the same in words.
    this.#progress = element("progress", { class: "progress", part: "progress", "aria-hidden": "true" });
    this.#progress.hidden = true;
    this.#list = element("ul", { class: "list", part: "list", "aria-label": "Processed files" });
    this.#status = element("p", { class: "status", part: "status", role: "status", "aria-live": "polite" });
    this.#error = element("p", { class: "error", part: "error", role: "alert" });
    this.#zone = element(
      "div",
      { class: "zone", part: "zone" },
      this.#input,
      this.#button,
      hint,
      element("slot", { name: "extra" }),
      this.#settings,
      this.#progress,
      this.#list,
      this.#status,
      this.#error,
    );
    root.append(this.#zone);
    this.#statefulParts = [this.#zone, this.#button, hint, this.#settings, this.#list, this.#status, this.#error];

    this.#button.addEventListener("click", () => {
      if (!this.#isDisabled()) this.#input.click();
    });
    this.#input.addEventListener("change", () => {
      const files = [...(this.#input.files ?? [])];
      this.#input.value = "";
      if (files.length > 0) this.#processQuietly(files);
    });
    this.#zone.addEventListener("dragenter", (event) => this.#onDragOver(event));
    this.#zone.addEventListener("dragover", (event) => this.#onDragOver(event));
    this.#zone.addEventListener("dragleave", (event) => {
      const to = event.relatedTarget;
      // Slotted content is the element's own child, not the zone's.
      if (!(to instanceof Node) || (!this.#zone.contains(to) && !this.contains(to))) {
        this.#setDragging(false);
      }
    });
    this.#zone.addEventListener("drop", (event) => {
      event.preventDefault();
      this.#setDragging(false);
      if (this.#isDisabled()) return;
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) this.#processQuietly(files);
    });
    this.#render();
  }

  connectedCallback() {
    for (const property of UPGRADED_PROPERTIES) this.#upgradeProperty(property);
    this.#render();
    this.#updateValidity();
    // An inline pipeline can be added or changed after the element is connected.
    this.#observer ??= new MutationObserver(() => {
      if (this.#sourceKey(this.#pipelineSource()) !== this.#preparedKey) this.#preparePipeline();
    });
    this.#observer.observe(this, { childList: true, subtree: true, characterData: true });
    // After the current script, so a page that sets `pipeline` right after adding the element is
    // not told the pipeline is missing.
    queueMicrotask(() => {
      if (this.isConnected && this.#preparedKey === undefined) this.#preparePipeline();
    });
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
    this.#pipelineController?.abort();
    this.#pipeline = undefined;
    this.#preparedKey = undefined;
    if (this.#busy) this.#generation += 1;
    this.#client?.dispose();
    this.#client = undefined;
    this.#setBusy(false);
  }

  attributeChangedCallback(name: string, previous: string | null, value: string | null) {
    if (previous === value) return;
    if (name === "pipeline") {
      if (this.isConnected) this.#preparePipeline();
      return;
    }
    if (name === "name") this.#updateFormValue();
    this.#render();
    this.#updateValidity();
  }

  formDisabledCallback(disabled: boolean) {
    this.#formDisabled = disabled;
    this.#render();
  }

  formResetCallback() {
    this.clear();
  }

  /**
   * The `pipeline` attribute: the URL or text of a pipeline file, a pipeline link or a pipeline
   * code. A file imported as data may be set too, and is kept as its text.
   */
  get pipeline(): string | null {
    return this.getAttribute("pipeline");
  }

  set pipeline(value: string | PipelineFile | null | undefined) {
    this.#setAttribute("pipeline", value === null || value === undefined ? null : pipelineText(value));
  }

  /** The form field name the processed files are submitted under. */
  get name() {
    return this.getAttribute("name") ?? "";
  }

  set name(value: string) {
    this.setAttribute("name", value);
  }

  /** File types the picker offers and the element takes, as for a file input. */
  get accept() {
    return this.getAttribute("accept") ?? "";
  }

  set accept(value: string) {
    this.setAttribute("accept", value);
  }

  get multiple() {
    return this.hasAttribute("multiple");
  }

  set multiple(value: boolean) {
    this.toggleAttribute("multiple", Boolean(value));
  }

  /** Files taken in one go: 1 without `multiple`. */
  get maxFiles() {
    return parseMaxFiles(this.getAttribute("max-files"), this.multiple);
  }

  set maxFiles(value: number) {
    this.setAttribute("max-files", String(value));
  }

  /** Bytes per file. The attribute also takes `KB` and `MB`. */
  get maxFileSize() {
    return parseByteSize(this.getAttribute("max-file-size"));
  }

  set maxFileSize(value: number) {
    this.setAttribute("max-file-size", String(value));
  }

  get required() {
    return this.hasAttribute("required");
  }

  set required(value: boolean) {
    this.toggleAttribute("required", Boolean(value));
  }

  get disabled() {
    return this.hasAttribute("disabled");
  }

  set disabled(value: boolean) {
    this.toggleAttribute("disabled", Boolean(value));
  }

  /** The picker button's text. */
  get label() {
    return this.getAttribute("label") ?? DEFAULT_LABEL;
  }

  set label(value: string) {
    this.setAttribute("label", value);
  }

  /** The processed files: the element's value. */
  get files(): readonly File[] {
    return [...this.#files];
  }

  /** What each processed file is, in the order of `files`. */
  get summary(): readonly DropFileSummary[] {
    return [...this.#summary];
  }

  /** True while files are being processed. */
  get processing() {
    return this.#busy;
  }

  get form() {
    return this.#internals.form;
  }

  get labels() {
    return this.#internals.labels;
  }

  get type() {
    return "hexlode-drop";
  }

  get validity() {
    return this.#internals.validity;
  }

  get validationMessage() {
    return this.#internals.validationMessage;
  }

  get willValidate() {
    return this.#internals.willValidate;
  }

  checkValidity() {
    return this.#internals.checkValidity();
  }

  reportValidity() {
    return this.#internals.reportValidity();
  }

  /**
   * Runs the pipeline on the files and makes what it wrote the element's value. Resolves with the
   * processed files; rejects with a HexlodeError, which is also dispatched as `hexlode-drop:error`.
   * Refused files leave the value as it was.
   */
  async process(input: Iterable<File> | ArrayLike<File>): Promise<File[]> {
    this.#generation += 1;
    const generation = this.#generation;
    // A new drop replaces the one still being processed.
    if (this.#busy) this.#stopClient();
    const files = Array.from(input);
    const previousSources = this.#sources;
    try {
      this.#check(files);
      this.#sources = files;
      this.#setBusy(true);
      this.#showError("");
      this.#showStatus(`Processing ${plural(files.length, "image", "images")}…`);
      this.#progress.removeAttribute("value");
      this.#dispatch<DropProcessingDetail>(PROCESSING_EVENT, { count: files.length });
      const named = await this.#pipelinePromise();
      this.#assertCurrent(generation);
      this.#client ??= new WorkerClient();
      const pipeline = this.#current?.named === named ? this.#current.pipeline : named.pipeline;
      const written = await this.#client.run(pipeline, files, (done, total) => {
        if (generation !== this.#generation) return;
        this.#showStatus(`Processed ${done} of ${total}…`);
        this.#progress.max = total;
        this.#progress.value = done;
      });
      this.#assertCurrent(generation);
      const outputs = outputFiles(written);
      this.#summary = written.map((file): DropFileSummary => {
        const source = file.source === undefined ? undefined : files[file.source];
        return {
          name: file.name,
          type: file.type,
          size: file.bytes.byteLength,
          ...(file.width === undefined ? {} : { width: file.width }),
          ...(file.height === undefined ? {} : { height: file.height }),
          ...(source ? { source: { name: source.name, type: source.type, size: source.size, file: source } } : {}),
        };
      });
      this.#files = outputs;
      this.#setBusy(false);
      this.#updateFormValue();
      this.#renderList();
      this.#showStatus(`${plural(outputs.length, "file", "files")} ready.`);
      this.#dispatch<DropProcessedDetail>(PROCESSED_EVENT, { files: [...outputs], summary: [...this.#summary] });
      this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      this.dispatchEvent(new Event("change", { bubbles: true }));
      return [...outputs];
    } catch (reason) {
      const error = toHexlodeError(reason, "processing_failed", "The images could not be processed.");
      if (generation === this.#generation) {
        this.#sources = previousSources;
        this.#setBusy(false);
        this.#showStatus("");
        this.#report(error);
      }
      throw error;
    }
  }

  /** Empties the value and stops any processing. */
  clear() {
    this.#generation += 1;
    if (this.#busy) this.#stopClient();
    this.#files = [];
    this.#sources = [];
    this.#summary = [];
    this.#setBusy(false);
    this.#updateFormValue();
    this.#renderList();
    this.#showStatus("");
    this.#showError("");
  }

  /** Runs `process` for a drop or a pick; failures are reported through the error event. */
  #processQuietly(files: File[]) {
    void this.process(files).catch(() => undefined);
  }

  #assertCurrent(generation: number) {
    if (generation !== this.#generation) throw new HexlodeError("cancelled", "Processing was cancelled.");
  }

  #stopClient() {
    this.#client?.dispose();
    this.#client = undefined;
  }

  #check(files: File[]) {
    if (this.#isDisabled()) throw new HexlodeError("disabled", "The element is disabled.");
    checkFiles(files, { maxFiles: this.maxFiles, maxBytes: this.maxFileSize, accept: this.accept || DEFAULT_ACCEPT });
  }

  #pipelineSource(): PipelineSource {
    const attribute = this.getAttribute("pipeline");
    if (attribute?.trim()) return { kind: "attribute", value: attribute, base: document.baseURI };
    const script = [...this.children].find(
      (child): child is HTMLScriptElement =>
        child instanceof HTMLScriptElement && INLINE_PIPELINE_TYPES.includes(child.type.trim().toLowerCase()),
    );
    if (script) return { kind: "inline", text: script.textContent ?? "" };
    return { kind: "none" };
  }

  #sourceKey(source: PipelineSource) {
    return JSON.stringify(source);
  }

  /** The pipeline, loaded once per source. A failed load is tried again on the next drop. */
  #pipelinePromise() {
    const source = this.#pipelineSource();
    const key = this.#sourceKey(source);
    if (this.#pipeline?.key === key) return this.#pipeline.promise;
    this.#pipelineController?.abort();
    const controller = new AbortController();
    this.#pipelineController = controller;
    const promise = loadPipeline(source, controller.signal);
    const entry = { key, promise };
    this.#pipeline = entry;
    void promise.then(
      (named) => {
        if (this.#pipeline === entry) this.#renderSettings(named);
      },
      () => {
        if (this.#pipeline === entry) this.#pipeline = undefined;
      },
    );
    return promise;
  }

  /** Loads the pipeline as soon as it is known, so a page learns of a bad one before any drop. */
  #preparePipeline() {
    this.#preparedKey = this.#sourceKey(this.#pipelineSource());
    void this.#pipelinePromise().then(
      () => {
        if (!this.#busy) this.#showError("");
      },
      (reason: unknown) => {
        const error = toHexlodeError(reason, "pipeline_invalid", "The pipeline could not be read.");
        if (error.code !== "cancelled" && this.isConnected) this.#report(error);
      },
    );
  }

  #report(error: HexlodeError) {
    if (error.code === "cancelled") return;
    this.#showError(error.message);
    this.#dispatch<HexlodeErrorDetail>(ERROR_EVENT, error.detail);
  }

  #dispatch<T>(type: string, detail: T) {
    this.dispatchEvent(new CustomEvent<T>(type, { detail, bubbles: true, composed: true }));
  }

  #onDragOver(event: DragEvent) {
    if (this.#isDisabled()) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    this.#setDragging(true);
  }

  #setDragging(dragging: boolean) {
    this.#zone.toggleAttribute("data-dragging", dragging);
    this.#setState("dragging", dragging);
  }

  #setBusy(busy: boolean) {
    this.#busy = busy;
    this.#zone.toggleAttribute("data-busy", busy);
    this.#zone.setAttribute("aria-busy", String(busy));
    this.#progress.hidden = !busy;
    this.#setState("processing", busy);
    this.#updateValidity();
  }

  /**
   * A state a page can style: an extra name on the parts, `::part(zone dragging)`, and where the
   * browser has custom states also one on the element, `:state(dragging)`.
   */
  #setState(state: "dragging" | "processing" | "disabled" | "invalid" | "has-files", on: boolean) {
    for (const part of this.#statefulParts) part.part.toggle(state, on);
    try {
      if (on) this.#internals.states.add(state);
      else this.#internals.states.delete(state);
    } catch {
      // Without custom states the part names above remain.
    }
  }

  #isDisabled() {
    return this.disabled || this.#formDisabled;
  }

  #updateFormValue() {
    if (this.#files.length === 0 || !this.name) {
      this.#internals.setFormValue(null);
      return;
    }
    const data = new FormData();
    for (const file of this.#files) data.append(this.name, file);
    this.#internals.setFormValue(data);
  }

  #updateValidity() {
    if (this.#busy) {
      this.#internals.setValidity({ customError: true }, BUSY_MESSAGE, this.#button);
    } else if (this.required && this.#files.length === 0) {
      this.#internals.setValidity({ valueMissing: true }, MISSING_MESSAGE, this.#button);
    } else {
      this.#internals.setValidity({});
    }
  }

  #render() {
    const disabled = this.#isDisabled();
    const label = this.label;
    this.#labelSlot.textContent = label;
    this.#button.disabled = disabled;
    this.#input.disabled = disabled;
    this.#settings.disabled = disabled;
    this.#input.multiple = this.multiple;
    this.#input.accept = this.accept || DEFAULT_ACCEPT;
    this.#zone.toggleAttribute("data-disabled", disabled);
    this.#setState("disabled", disabled);
    this.#internals.ariaLabel = label;
    this.#internals.ariaDisabled = String(disabled);
    const maxFiles = this.maxFiles;
    const count = maxFiles === 1 ? "one image" : `up to ${maxFiles} images`;
    this.#hintSlot.textContent = `or drop ${count} here, ${describeBytes(this.maxFileSize)} each at most. They are processed on this device.`;
  }

  /** A control for each setting the pipeline's tool pins. A change runs the same images again. */
  #renderSettings(named: NamedPipeline) {
    const current = { named, pipeline: named.pipeline };
    this.#current = current;
    const fields = toolFields(named, NODE_CATALOGUE);
    this.#settings.hidden = fields.length === 0;
    this.#settings.replaceChildren(
      ...fields.flatMap((field) =>
        pinnedControls(field, (value, child) => {
          current.pipeline = withPinnedValue(current.pipeline, NODE_CATALOGUE, field.pin, value, child);
          if (this.#sources.length > 0) this.#processQuietly(this.#sources);
        }),
      ),
    );
  }

  #renderList() {
    this.#setState("has-files", this.#files.length > 0);
    const thumbnails = this.#files.map((file) => {
      const canvas = element("canvas", { class: "thumbnail", part: "thumbnail", "aria-hidden": "true" });
      canvas.hidden = true;
      return { canvas, file };
    });
    this.#list.replaceChildren(
      ...this.#summary.map((file, index) => {
        const row = element(
          "li",
          { class: "file", part: "file" },
          line("file-name", file.name),
          line("file-detail", describeFile(file)),
          line("file-size", describeBytes(file.size)),
          line("file-saved", describeSaving(file)),
        );
        const thumbnail = thumbnails[index];
        if (thumbnail) row.prepend(thumbnail.canvas);
        return row;
      }),
    );
    void this.#drawThumbnails(thumbnails);
  }

  /** One at a time, so a long list never decodes everything at once. Stops when the list changes. */
  async #drawThumbnails(thumbnails: { canvas: HTMLCanvasElement; file: File }[]) {
    for (const { canvas, file } of thumbnails) {
      if (canvas.parentNode?.parentNode !== this.#list) return;
      await drawThumbnail(canvas, file);
    }
  }

  #showStatus(message: string) {
    this.#status.textContent = message;
  }

  #showError(message: string) {
    this.#error.textContent = message;
    this.#setState("invalid", message !== "");
  }

  #setAttribute(name: string, value: string | null) {
    if (value === null) this.removeAttribute(name);
    else this.setAttribute(name, value);
  }

  /** A property set on the element before it was defined, reapplied through its setter. */
  #upgradeProperty(property: (typeof UPGRADED_PROPERTIES)[number]) {
    if (!Object.hasOwn(this, property)) return;
    const value: unknown = Reflect.get(this, property);
    Reflect.deleteProperty(this, property);
    Reflect.set(this, property, value);
  }
}
