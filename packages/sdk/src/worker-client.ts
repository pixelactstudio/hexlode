/**
 * Runs pipelines in the element's engine worker and hands back what they wrote.
 *
 * The worker is a file beside this module. A page that bundles the package bundles the worker
 * through `new Worker(new URL(...), { type: "module" })`. A page that loads the package from a CDN
 * cannot start a worker from another origin, so it starts a same-origin worker from a `blob:` URL
 * that imports the CDN's worker module; that module then loads its codecs from the CDN as well.
 */
import type { Pipeline } from "@hexlode/format";

import { WORKER_NAME } from "#/constants";
import { HexlodeError } from "#/errors";
import { type WorkerRequest, type WorkerResponse, workerResponseSchema, type WrittenFile } from "#/validators";

/** The worker's file, beside this module. The package build renames it to the built worker. */
const WORKER_FILE = "./sdk.worker.ts";

const ENGINE_UNAVAILABLE =
  "The image engine could not start. Check your connection, and that this page's Content Security Policy allows the worker in worker-src: from a CDN, both blob: and the CDN.";

interface Pending {
  request: WorkerRequest;
  onProgress: (done: number, total: number) => void;
  resolve: (files: WrittenFile[]) => void;
  reject: (reason: HexlodeError) => void;
}

interface Started {
  worker: Worker;
  /** Started from a `blob:` URL, which is revoked once the worker has loaded. */
  shim?: string;
  loaded: boolean;
}

/** Starts the bundled worker, which bundlers recognise and build with its codecs. */
function startBundled(): Started {
  return {
    worker: new Worker(new URL("./sdk.worker.ts", import.meta.url), { type: "module", name: WORKER_NAME }),
    loaded: false,
  };
}

/** Starts a same-origin worker that imports the worker module from wherever this module came from. */
function startShim(): Started {
  const url = new URL(WORKER_FILE, import.meta.url);
  const shim = URL.createObjectURL(new Blob([`import ${JSON.stringify(url.href)};\n`], { type: "text/javascript" }));
  return { worker: new Worker(shim, { type: "module", name: WORKER_NAME }), shim, loaded: false };
}

/** Whether the worker module is on another origin than the page, as when the package comes from a CDN. */
function crossOrigin() {
  return new URL(WORKER_FILE, import.meta.url).origin !== globalThis.location.origin;
}

export class WorkerClient {
  #started: Started | undefined;
  #usesShim = false;
  #nextId = 0;
  readonly #pending = new Map<number, Pending>();

  /** Runs the pipeline on the files. Rejects with a HexlodeError. */
  run(pipeline: Pipeline, files: File[], onProgress: Pending["onProgress"]) {
    const id = this.#nextId;
    this.#nextId += 1;
    const request: WorkerRequest = { type: "process", id, pipeline, files };
    return new Promise<WrittenFile[]>((resolve, reject) => {
      this.#pending.set(id, { request, onProgress, resolve, reject });
      try {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage takes no target origin.
        this.#worker().postMessage(request);
      } catch {
        this.#pending.delete(id);
        reject(new HexlodeError("engine_unavailable", ENGINE_UNAVAILABLE));
      }
    });
  }

  /** Stops the worker, which frees its memory, and rejects every run still going. */
  dispose(reason = new HexlodeError("cancelled", "Processing was cancelled.")) {
    this.#stop();
    const pending = [...this.#pending.values()];
    this.#pending.clear();
    for (const entry of pending) entry.reject(reason);
  }

  #worker() {
    if (this.#started) return this.#started.worker;
    let started: Started;
    if (this.#usesShim) {
      started = startShim();
    } else {
      try {
        started = startBundled();
      } catch {
        // Browsers refuse a worker script from another origin as the worker is constructed.
        this.#usesShim = true;
        started = startShim();
      }
    }
    this.#listen(started);
    this.#started = started;
    return started.worker;
  }

  #listen(started: Started) {
    const { worker } = started;
    worker.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (this.#started !== started) return;
      const parsed = workerResponseSchema.safeParse(event.data);
      if (!parsed.success) return;
      if (!started.loaded) {
        started.loaded = true;
        if (started.shim) URL.revokeObjectURL(started.shim);
      }
      this.#receive(parsed.data);
    });
    const fail = () => {
      if (this.#started !== started) return;
      // A worker script refused for its origin fails before it loads; try again through a shim.
      if (!started.loaded && !this.#usesShim && crossOrigin()) {
        this.#usesShim = true;
        this.#restart();
        return;
      }
      this.dispose(new HexlodeError("engine_unavailable", ENGINE_UNAVAILABLE));
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
  }

  #receive(message: WorkerResponse) {
    switch (message.type) {
      case "ready":
        return;
      case "progress":
        this.#pending.get(message.id)?.onProgress(message.done, message.total);
        return;
      case "done": {
        const entry = this.#pending.get(message.id);
        this.#pending.delete(message.id);
        entry?.resolve(message.files);
        return;
      }
      case "failed": {
        const entry = this.#pending.get(message.id);
        this.#pending.delete(message.id);
        // A codec that failed to load stays failed in its worker, so the runs after it get a new one.
        if (message.stale) this.#restart();
        entry?.reject(new HexlodeError(message.code, message.message));
        return;
      }
    }
  }

  /** Stops the worker and sends the runs still going to a new one. */
  #restart() {
    this.#stop();
    for (const { request } of this.#pending.values()) {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage takes no target origin.
      this.#worker().postMessage(request);
    }
  }

  #stop() {
    const started = this.#started;
    this.#started = undefined;
    if (!started) return;
    started.worker.terminate();
    if (started.shim && !started.loaded) URL.revokeObjectURL(started.shim);
  }
}
