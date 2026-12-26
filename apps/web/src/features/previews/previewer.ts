/**
 * Main-thread side of live previews. The latest render request wins; older ones resolve to null.
 */
import { createId } from "@hexlode/core/engine";
import type { Pipeline } from "@hexlode/format";
import { PREVIEW_SAMPLE_EDGE, PREVIEW_STOPPED_MESSAGE, PREVIEW_STUCK_MS } from "#/features/previews/constants";
import {
  type NodePreview,
  type NodeView,
  type PreviewRequest,
  type PreviewResponse,
  previewResponseSchema,
  type ViewAgainst,
  type ViewMode,
} from "#/features/previews/protocol";
import { reportError } from "#/features/usage/usage";

export type { NodePreview, NodeView, ViewAgainst, ViewMode } from "#/features/previews/protocol";

export interface SampleInfo {
  name: string;
  width: number;
  height: number;
  format: string;
}

type SampleRequest = Extract<PreviewRequest, { type: "sample" }>;
type RenderRequest = Extract<PreviewRequest, { type: "render" }>;

/** A request as its caller writes it, before it gets its id. */
type Unsent<T> = T extends unknown ? Omit<T, "requestId"> : never;

interface Waiting {
  message: PreviewRequest;
  /** Null means a newer request replaced this one. */
  resolve: (response: PreviewResponse | null) => void;
  reject: (reason: Error) => void;
  onNode?: (preview: NodePreview) => void;
}

export function createPreviewer(createWorker: () => Worker) {
  let counter = 0;
  /** Requests without an answer yet, oldest first. */
  const waiting = new Map<number, Waiting>();
  /** The sample the worker holds, for a worker that takes over. */
  let held: SampleRequest | undefined;
  /** The worker has loaded and answered once, so silence means it is busy. */
  let answering = false;
  let stuckTimer: ReturnType<typeof setTimeout> | undefined;
  /** The worker could not load a codec and keeps that failure, so the next sample or render gets a new one. */
  let stale = false;
  /** Set once the worker crashes; every request after that fails with it. */
  let failure: Error | undefined;

  const start = () => {
    const started = createWorker();
    started.addEventListener("message", (event: MessageEvent<unknown>) => {
      const parsed = previewResponseSchema.safeParse(event.data);
      if (!parsed.success) return;
      answering = true;
      const response = parsed.data;
      const asked = waiting.get(response.requestId);
      if (response.type === "node") {
        const { fault } = response.node;
        if (fault) reportError(fault, { source: "preview" });
        asked?.onNode?.(response.node);
        return;
      }
      waiting.delete(response.requestId);
      // Only an answer someone waits for, so a new worker's own repeat of the sample cannot loop.
      if (asked && "stale" in response && response.stale) stale = true;
      asked?.resolve(response);
    });
    // A crashed worker never answers, so the requests it holds fail instead of waiting forever.
    started.addEventListener("error", (event: ErrorEvent) => {
      event.preventDefault();
      clearTimeout(stuckTimer);
      failure = new Error(event.message || PREVIEW_STOPPED_MESSAGE);
      reportError(failure, { source: "preview" });
      for (const { reject } of waiting.values()) reject(failure);
      waiting.clear();
    });
    return started;
  };
  let worker = start();

  const send = (message: PreviewRequest) => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A worker takes no target origin; this is Worker.postMessage.
    worker.postMessage(message);
  };

  const request = (unsent: Unsent<PreviewRequest>, onNode?: Waiting["onNode"]) => {
    counter += 1;
    const message = { ...unsent, requestId: counter } as PreviewRequest;
    return new Promise<PreviewResponse | null>((resolve, reject) => {
      if (failure) {
        reject(failure);
        return;
      }
      waiting.set(message.requestId, { message, resolve, reject, onNode });
      send(message);
    });
  };

  /** Lets go of the waiting requests of a type sent before this one, and says whether there were any. */
  const supersede = (type: PreviewRequest["type"], before = Number.POSITIVE_INFINITY) => {
    let any = false;
    for (const [requestId, { message, resolve }] of waiting) {
      if (message.type !== type || requestId >= before) continue;
      waiting.delete(requestId);
      resolve(null);
      any = true;
    }
    return any;
  };

  /** Starts a new worker in place of one, with its sample and the requests still wanted. */
  const replaceWorker = () => {
    clearTimeout(stuckTimer);
    stuckTimer = undefined;
    answering = false;
    stale = false;
    worker.terminate();
    worker = start();
    supersede("ping");
    // The new worker has rendered nothing to view yet.
    supersede("view");
    // Renders of the sample before one still being read would only hold it up again.
    const next = [...waiting.values()].findLast(({ message }) => message.type === "sample");
    if (next) supersede("render", next.message.requestId);
    if (held) send(held);
    for (const { message } of waiting.values()) send(message);
  };

  /**
   * Checks that the worker still reads its messages after a render was replaced. Full-size encodes
   * take seconds inside WebAssembly, where nothing can stop them. The small previews keep their
   * worker: their steps are short, and its step cache is worth more than the wait.
   */
  const checkWorker = () => {
    if (held?.edge !== null || !answering || stuckTimer !== undefined) return;
    stuckTimer = setTimeout(replaceWorker, PREVIEW_STUCK_MS);
    const answered = () => {
      clearTimeout(stuckTimer);
      stuckTimer = undefined;
    };
    void request({ type: "ping" }).then((response) => {
      if (response) answered();
      return response;
    }, answered);
  };

  return {
    /** Whether the worker crashed. A new previewer is needed to preview again. */
    get failed() {
      return failure !== undefined;
    },
    /** `edge` is the longest edge of the working copy; null works on the file at full size. */
    async setSample(
      file: Blob,
      name: string,
      { edge = PREVIEW_SAMPLE_EDGE }: { edge?: number | null } = {},
    ): Promise<SampleInfo> {
      const busy = [...waiting.values()].some(({ message }) => message.type === "render");
      const sample = { type: "sample" as const, file, name, key: createId(), edge };
      if (stale) replaceWorker();
      const response = request(sample);
      const requestId = counter;
      if (busy) checkWorker();
      const result = await response;
      if (result?.type !== "sample" || result.error) {
        throw new Error((result?.type === "sample" && result.error) || "The sample failed.");
      }
      held = { ...sample, requestId };
      // The worker stopped rendering the sample before this one.
      supersede("render", requestId);
      return {
        name: result.name ?? name,
        width: result.width ?? 0,
        height: result.height ?? 0,
        format: result.format ?? "",
      };
    },
    /**
     * Renders the pipeline. `onNode` is called for each node as soon as its preview is ready, before
     * the render finishes. `focus` is the node to have ready first. A newer render stops an older
     * one, which resolves to null.
     */
    async render(
      pipeline: Pipeline,
      { focus, onNode }: { focus?: string; onNode?: (preview: NodePreview) => void } = {},
    ): Promise<NodePreview[] | null> {
      const replaced = supersede("render");
      const renewed = stale;
      if (renewed) replaceWorker();
      const sent = pipeline as unknown as RenderRequest["pipeline"];
      const response = request({ type: "render", pipeline: sent, focus }, onNode);
      if (replaced && !renewed) checkWorker();
      const result = await response;
      if (result?.type !== "render") return null;
      if (result.fault) reportError(result.fault, { source: "preview" });
      if (result.error) throw new Error(result.error);
      return result.nodes;
    },
    /**
     * One node's output from the last render at the sample's size, with a reference to compare
     * against or a diff. Works during a render for any node already reported. Resolves to null when
     * a newer view was requested before this one finished.
     */
    async view(options: { nodeId: string; mode: ViewMode; against: ViewAgainst }): Promise<NodeView | null> {
      supersede("view");
      const result = await request({ type: "view", ...options });
      if (result?.type !== "view") return null;
      const { type: _type, requestId: _id, ...view } = result;
      return view;
    },
    dispose() {
      clearTimeout(stuckTimer);
      worker.terminate();
      waiting.clear();
    },
  };
}

export type Previewer = ReturnType<typeof createPreviewer>;
