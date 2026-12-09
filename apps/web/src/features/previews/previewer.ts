/**
 * Main-thread side of live previews. The latest render request wins; older ones resolve to null.
 */
import type { LoadedCustomNode } from "@hexlode/core/custom-nodes";
import type { Pipeline } from "@hexlode/format";
import { PREVIEW_STOPPED_MESSAGE } from "#/features/previews/constants";
import {
  type NodePreview,
  type NodeView,
  type PreviewResponse,
  previewResponseSchema,
  type ViewAgainst,
  type ViewMode,
} from "#/features/previews/protocol";

export type { NodePreview, NodeView, ViewAgainst, ViewMode } from "#/features/previews/protocol";

export interface SampleInfo {
  name: string;
  width: number;
  height: number;
  format: string;
}

export function createPreviewer(createWorker: () => Worker) {
  const worker = createWorker();
  let counter = 0;
  let latestRender = 0;
  let latestView = 0;
  const waiting = new Map<number, { resolve: (response: PreviewResponse) => void; reject: (reason: Error) => void }>();
  /** Set once the worker crashes; every request after that fails with it. */
  let failure: Error | undefined;
  /** Custom node modules the worker was sent, by SHA-256. It keeps them, so each goes once. */
  const sentModules = new Set<string>();

  worker.addEventListener("message", (event: MessageEvent<unknown>) => {
    const parsed = previewResponseSchema.safeParse(event.data);
    if (!parsed.success) return;
    waiting.get(parsed.data.requestId)?.resolve(parsed.data);
    waiting.delete(parsed.data.requestId);
  });

  // A crashed worker never answers, so the requests it holds fail instead of waiting forever.
  worker.addEventListener("error", (event: ErrorEvent) => {
    event.preventDefault();
    failure = new Error(event.message || PREVIEW_STOPPED_MESSAGE);
    for (const { reject } of waiting.values()) reject(failure);
    waiting.clear();
  });

  const request = (message: Record<string, unknown>) => {
    counter += 1;
    const requestId = counter;
    const response = new Promise<PreviewResponse>((resolve, reject) => {
      if (failure) {
        reject(failure);
        return;
      }
      waiting.set(requestId, { resolve, reject });
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A worker takes no target origin; this is Worker.postMessage.
      worker.postMessage({ ...message, requestId });
    });
    return { requestId, response };
  };

  return {
    /** Whether the worker crashed. A new previewer is needed to preview again. */
    get failed() {
      return failure !== undefined;
    },
    async setSample(file: Blob, name: string): Promise<SampleInfo> {
      const { response } = request({ type: "sample", file, name });
      const result = await response;
      if (result.type !== "sample" || result.error) {
        throw new Error(result.type === "sample" ? result.error : "The sample failed.");
      }
      return {
        name: result.name ?? name,
        width: result.width ?? 0,
        height: result.height ?? 0,
        format: result.format ?? "",
      };
    },
    /**
     * Renders the pipeline with the checked modules of the custom nodes it uses. Resolves to null
     * when a newer render was requested before this one finished.
     */
    async render(pipeline: Pipeline, customNodes: readonly LoadedCustomNode[] = []): Promise<NodePreview[] | null> {
      const { requestId, response } = request({
        type: "render",
        pipeline,
        customNodes: customNodes.map(({ sha256, manifest, bytes }) => {
          const known = sentModules.has(sha256);
          sentModules.add(sha256);
          return known ? { sha256, manifest } : { sha256, manifest, module: bytes };
        }),
      });
      latestRender = requestId;
      const result = await response;
      if (result.type !== "render" || result.superseded || requestId !== latestRender) return null;
      if (result.error) {
        // A render that failed may have failed before the worker kept a module, so send them again.
        sentModules.clear();
        throw new Error(result.error);
      }
      return result.nodes;
    },
    /**
     * One node's output from the last render at the sample's size, with a reference to compare
     * against or a diff. Resolves to null when a newer view was requested before this one finished.
     */
    async view(options: { nodeId: string; mode: ViewMode; against: ViewAgainst }): Promise<NodeView | null> {
      const { requestId, response } = request({ type: "view", ...options });
      latestView = requestId;
      const result = await response;
      if (result.type !== "view" || result.superseded || requestId !== latestView) return null;
      const { type: _type, requestId: _id, superseded: _superseded, ...view } = result;
      return view;
    },
    dispose() {
      worker.terminate();
      waiting.clear();
    },
  };
}

export type Previewer = ReturnType<typeof createPreviewer>;
