/**
 * Runs flows in a pool of engine workers. Each worker carries one source item at a time through
 * the whole pipeline, so the number of items held in memory is bounded by the pool size, not by
 * the batch size. When a run has fewer items than the pool has workers, an idle worker encodes for
 * a busy one: the busy worker offers the encode, and its pixels move through this thread without
 * being copied.
 */
import { ENGINE_CRASHED_MESSAGE, ENGINE_LOAD_FAILED_MESSAGE } from "#/constants";
import { appDirectory } from "#/opfs/files";
import { isMemoryDirectory } from "#/opfs/memory-directory";
import type { FolderTarget } from "#/opfs/folder-output";
import { clearRuns, createOpfsOutputStore, holdRun } from "#/opfs/run-stores";
import type { StepCacheIndex } from "#/opfs/step-cache";
import { createId, type Fault, type OutputStore, type RunEvent, type RunHost } from "@hexlode/core/engine";
import { type WorkerRequest, type WorkerResponse, workerResponseSchema } from "#/worker-protocol";

export interface PoolHostOptions {
  size: number;
  createWorker: () => Worker;
  /** The step cache index, or null to run without a step cache. */
  index: StepCacheIndex | null;
  root?: FileSystemDirectoryHandle;
  folders?: Map<string, FolderTarget>;
  archiveNames?: Map<string, string>;
  singleFileAsIs?: boolean;
  /** Called when a worker crashes or fails to start, for error reports. */
  onFault?: (fault: Fault) => void;
}

interface Task {
  emit: (event: RunEvent) => void;
  resolve: () => void;
  reject: (reason: Error) => void;
  /** The index of the source item the task carries. Absent for combining nodes. */
  source?: number;
}

interface PoolWorker {
  worker: Worker;
  busy: boolean;
  /** Tasks sent to this worker that have not finished. */
  tasks: Map<string, Task>;
  /** Set once the worker sends a message, which shows its script loaded. */
  loaded: boolean;
  /** Set once the worker fails to start, for example when its script fails to load. */
  failure?: Error;
  /** Set once a codec failed to load in it. A new worker tries the download again. */
  stale?: boolean;
  /** The worker this one encodes for. `started` once it has the pixels. */
  lent?: { to: PoolWorker; workId: string; started: boolean };
}

function send(entry: PoolWorker, message: WorkerRequest, transfer: Transferable[] = []) {
  entry.worker.postMessage(message, transfer);
}

export function createWorkerPoolHost(options: PoolHostOptions): RunHost & { dispose: () => void } {
  let workers: PoolWorker[] = [];
  let waiting: ((worker: PoolWorker) => void)[] = [];
  let output: (OutputStore & { record: ReturnType<typeof createOpfsOutputStore>["record"] }) | undefined;
  let beginMessage: WorkerRequest | undefined;
  /** Whether the workers hold what waits at combining nodes, so none may be replaced mid-run. */
  let keepsItems = false;
  /** The current run's Files node, where an item whose worker crashed is reported failed. */
  let filesId: string | undefined;
  /** Releases this host's hold on its latest run, whose deliveries may still be downloaded. */
  let releaseRun: (() => void) | undefined;

  /** Answers a worker's offer: an idle worker when there is one that no item waits for. */
  const lend = (to: PoolWorker, workId: string) => {
    // A last message of a worker that was stopped, which will not send the pixels.
    if (!workers.includes(to)) return;
    const idle = waiting.length === 0 ? workers.find((entry) => !entry.busy && !entry.failure) : undefined;
    if (idle) {
      idle.busy = true;
      idle.lent = { to, workId, started: false };
    }
    send(to, { type: idle ? "lent" : "declined", workId });
  };

  /** Ends the loans of a worker that stopped: what it encoded for another, and what it was lent. */
  const endLoans = (stopped: PoolWorker) => {
    const { lent } = stopped;
    stopped.lent = undefined;
    if (lent) send(lent.to, { type: "declined", workId: lent.workId });
    for (const entry of workers) {
      // One that has the pixels already is freed when it finishes.
      if (entry.lent?.to !== stopped || entry.lent.started) continue;
      entry.lent = undefined;
      release(entry);
    }
  };

  const onMessage = (entry: PoolWorker) => (event: MessageEvent<unknown>) => {
    const parsed = workerResponseSchema.safeParse(event.data);
    if (!parsed.success) return;
    entry.loaded = true;
    const message: WorkerResponse = parsed.data;
    switch (message.type) {
      case "event":
        entry.tasks.get(message.taskId)?.emit(message.event as unknown as RunEvent);
        break;
      case "cache-used":
        options.index?.used(message.key);
        break;
      case "cache-stored":
        void options.index?.stored(message.key, message.bytes, message.entry as never);
        break;
      case "output":
        output?.record(message.written);
        break;
      case "offer":
        lend(entry, message.workId);
        break;
      case "encode": {
        const helper = workers.find(({ lent }) => lent?.workId === message.workId);
        if (helper?.lent) {
          helper.lent.started = true;
          send(helper, message, [message.pixels.data.buffer as ArrayBuffer]);
        } else {
          send(entry, { type: "declined", workId: message.workId });
        }
        break;
      }
      case "encoded":
      case "encode-failed": {
        const { lent } = entry;
        if (lent?.workId !== message.workId) break;
        entry.lent = undefined;
        send(lent.to, message, message.type === "encoded" ? [message.bytes.buffer as ArrayBuffer] : []);
        if (message.type === "encode-failed" && message.stale) entry.stale = true;
        retire(entry);
        break;
      }
      case "done":
        entry.stale ||= message.stale;
        entry.tasks.get(message.taskId)?.resolve();
        entry.tasks.delete(message.taskId);
        break;
      case "failed":
        entry.stale ||= message.stale;
        // The worker's error name and stack survive, so the run can tell a bug from a bad file.
        entry.tasks.get(message.taskId)?.reject(Object.assign(new Error(message.message), message.fault));
        entry.tasks.delete(message.taskId);
        break;
    }
  };

  /** Reports a source item as failed so the run goes on; other tasks fail with the crash. */
  const failCrashed = (task: Task) => {
    if (task.source === undefined || filesId === undefined) {
      task.reject(new Error(ENGINE_CRASHED_MESSAGE));
      return;
    }
    task.emit({
      type: "node-item",
      nodeId: filesId,
      source: task.source,
      status: "failed",
      ms: 0,
      error: ENGINE_CRASHED_MESSAGE,
      code: "engine_crashed",
    });
    task.resolve();
  };

  const spawn = (): PoolWorker => {
    const worker = options.createWorker();
    const entry: PoolWorker = { worker, busy: false, tasks: new Map(), loaded: false };
    worker.addEventListener("message", onMessage(entry));
    worker.addEventListener("error", (event) => {
      event.preventDefault();
      const message = event.message || ENGINE_LOAD_FAILED_MESSAGE;
      options.onFault?.({
        name: "WorkerError",
        message,
        ...(event.filename ? { stack: `${message}\n    at ${event.filename}:${event.lineno}:${event.colno}` } : {}),
      });
      const tasks = [...entry.tasks.values()];
      entry.tasks.clear();
      const wasLent = entry.lent !== undefined;
      endLoans(entry);
      // A worker that crashes while working is replaced and only its own items fail. A script
      // that fails to load errors with no message; that worker stays failed until the next run.
      if ((tasks.length > 0 || wasLent) && (entry.loaded || event.message)) {
        replace(entry);
        for (const task of tasks) failCrashed(task);
        return;
      }
      entry.failure = new Error(event.message || ENGINE_LOAD_FAILED_MESSAGE);
      for (const task of tasks) task.reject(entry.failure);
      if (wasLent) release(entry);
    });
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage takes no target origin.
    if (beginMessage) worker.postMessage(beginMessage);
    return entry;
  };

  const replace = (entry: PoolWorker) => {
    entry.worker.terminate();
    const index = workers.indexOf(entry);
    if (index === -1) return;
    const fresh = spawn();
    workers[index] = fresh;
    release(fresh);
  };

  /** Frees a worker that finished, or starts a new one in its place if it can no longer load codecs. */
  const retire = (entry: PoolWorker) => {
    if (entry.stale && !keepsItems) replace(entry);
    else release(entry);
  };

  const terminateAll = () => {
    const stopped = workers;
    workers = [];
    for (const { worker, tasks } of stopped) {
      worker.terminate();
      for (const task of tasks.values()) task.reject(new Error("The run was cancelled."));
      tasks.clear();
    }
  };

  const acquire = () =>
    new Promise<PoolWorker>((resolve) => {
      const idle = workers.find((entry) => !entry.busy);
      if (idle) {
        idle.busy = true;
        resolve(idle);
      } else {
        waiting.push((entry) => {
          entry.busy = true;
          resolve(entry);
        });
      }
    });

  const release = (entry: PoolWorker) => {
    entry.busy = false;
    const next = waiting.shift();
    if (next) next(entry);
  };

  const dispatch = async (
    request: (taskId: string) => WorkerRequest,
    emit: (event: RunEvent) => void,
    signal: AbortSignal,
    source?: number,
  ) => {
    if (signal.aborted) return;
    const entry = await acquire();
    const taskId = createId();
    // Each dispatch needs its own listener: addEventListener ignores a function already listening,
    // so a shared one would be removed by the first dispatch to finish while others still run.
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- the identity must be per dispatch.
    const onAbort = () => terminateAll();
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      if (entry.failure) throw entry.failure;
      await new Promise<void>((resolve, reject) => {
        entry.tasks.set(taskId, { emit, resolve, reject, source });
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage takes no target origin.
        entry.worker.postMessage(request(taskId));
      });
    } finally {
      signal.removeEventListener("abort", onAbort);
      if (workers.includes(entry)) retire(entry);
    }
  };

  return {
    concurrency: options.size,
    async begin({ runId, pipeline, plan }) {
      const root = options.root ?? (await appDirectory());
      // One worker, which keeps the items waiting at combining nodes in its own memory.
      const inMemory = isMemoryDirectory(root);
      keepsItems = inMemory;
      const size = inMemory ? 1 : options.size;
      releaseRun?.();
      releaseRun = await holdRun(runId);
      await clearRuns(root, runId);
      output = createOpfsOutputStore(root, runId, {
        folders: options.folders,
        archiveNames: options.archiveNames,
        singleFileAsIs: options.singleFileAsIs,
      });
      beginMessage = {
        type: "begin",
        runId,
        pipeline,
        stepCache: !inMemory && options.index !== null,
        workers: size,
        ...(inMemory ? { inMemory } : {}),
      };
      filesId = plan?.filesId ?? pipeline.nodes.find((node) => node.type === "files")?.id;
      waiting = [];
      if (workers.length !== size || workers.some((entry) => entry.failure || entry.stale)) {
        for (const { worker } of workers) worker.terminate();
        workers = Array.from({ length: size }, spawn);
      } else {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage takes no target origin.
        for (const { worker } of workers) worker.postMessage(beginMessage);
      }
    },
    runSource(source, emit, signal) {
      if (!source.file) throw new Error("Worker runs need the file of each source item.");
      const file = source.file;
      return dispatch(
        (taskId) => ({
          type: "source",
          taskId,
          source: { index: source.index, key: source.key, meta: source.meta, file },
        }),
        emit,
        signal,
        source.index,
      );
    },
    runCombining(nodeId, emit, signal) {
      return dispatch((taskId) => ({ type: "combining", taskId, nodeId }), emit, signal);
    },
    deliver(nodeId) {
      if (!output) throw new Error("The run has not started.");
      return output.deliver(nodeId);
    },
    async end() {
      await options.index?.persist();
    },
    dispose() {
      terminateAll();
      releaseRun?.();
      releaseRun = undefined;
    },
  };
}
