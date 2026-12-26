/**
 * Autopilot: while the tab is open, each rule looks at its source folder every few seconds and
 * runs new or changed files through its saved pipeline, writing the outputs into its output
 * folder without replacing anything. Plain TypeScript; the page subscribes.
 */
import { createId } from "@hexlode/core/engine";
import type { InputFile } from "@hexlode/core/images";
import type { NamedPipeline, Pipeline } from "@hexlode/format";
import type { FolderTarget } from "@hexlode/host-browser";

import { MAX_FAILED_RUNS, MAX_FILE_BYTES, MAX_RULES, POLL_INTERVAL_MS } from "#/features/autopilot/constants";
import type { RuleStore } from "#/features/autopilot/rule-store";
import { listFiles, pickNew, remember, settled } from "#/features/autopilot/seen-files";
import type { AutopilotRule, PassResult, RuleView, SeenFile, WatchedFolder } from "#/features/autopilot/types";
import { track } from "#/features/usage/usage";
import { formatBytes, formatCount } from "#/lib/format";

type Mode = "read" | "readwrite";

/** The permission methods Chromium adds to folder handles. */
interface PermissionMethods {
  queryPermission?: (descriptor: { mode: Mode }) => Promise<PermissionState>;
  requestPermission?: (descriptor: { mode: Mode }) => Promise<PermissionState>;
}

/** Whether the page may use a folder; with `ask`, asks the user, which needs a click to allow it. */
async function mayUse(handle: FileSystemDirectoryHandle, mode: Mode, ask: boolean) {
  const methods = handle as FileSystemDirectoryHandle & PermissionMethods;
  if (!methods.queryPermission) return true;
  if ((await methods.queryPermission({ mode })) === "granted") return true;
  if (!ask || !methods.requestPermission) return false;
  return (await methods.requestPermission({ mode })) === "granted";
}

async function mayUseBoth(rule: AutopilotRule, ask: boolean) {
  return (await mayUse(rule.source, "read", ask)) && (await mayUse(rule.output, "readwrite", ask));
}

/** Folder handles list their entries; the DOM types this app builds with do not say so. */
function watched(handle: FileSystemDirectoryHandle) {
  return handle as unknown as WatchedFolder;
}

function plural(count: number, noun: string) {
  return `${formatCount(count)} ${noun}${count === 1 ? "" : "s"}`;
}

export interface AutopilotOptions {
  store: RuleStore;
  /** The saved pipeline a rule runs, or undefined once it was deleted. */
  pipelineOf: (id: string) => NamedPipeline | undefined;
  /** Runs a pipeline on files and writes its outputs into `output`. */
  runFiles: (ruleId: string, pipeline: Pipeline, files: InputFile[], output: FolderTarget) => Promise<PassResult>;
  now?: () => number;
}

export interface AutopilotState {
  loaded: boolean;
  rules: RuleView[];
}

function viewOf(rule: AutopilotRule, status: RuleView["status"]): RuleView {
  return { ...rule, status, lastRunAt: null, lastFiles: 0, lastWritten: 0, lastFailed: 0, message: null };
}

function ruleOf({ id, pipelineId, source, output, paused, createdAt }: RuleView): AutopilotRule {
  return { id, pipelineId, source, output, paused, createdAt };
}

/** `folder`, telling of every file made in it or in a folder below it. */
function noticingFiles(folder: FolderTarget, onCreate: () => void): FolderTarget {
  return {
    async getDirectoryHandle(name, options) {
      const inner = await folder.getDirectoryHandle(name, options);
      // Output delivery only calls these two methods on a subfolder, so the wrapper stands in.
      return noticingFiles(inner, onCreate) as unknown as FileSystemDirectoryHandle;
    },
    async getFileHandle(name, options) {
      const handle = await folder.getFileHandle(name, options);
      if (options?.create) onCreate();
      return handle;
    },
  };
}

/** A file as its failed runs are counted: a changed one starts again. A name cannot hold "/". */
function keyOf({ name, size, lastModified }: SeenFile) {
  return `${name}/${size}/${lastModified}`;
}

export function createAutopilot({ store, pipelineOf, runFiles, now = () => Date.now() }: AutopilotOptions) {
  const listeners = new Set<() => void>();
  const views = new Map<string, RuleView>();
  /** One writer per rule, so the run plumbing sees the same folder each time. */
  const outputs = new Map<string, FolderTarget>();
  /** What each rule's folder held at its last look. */
  const looks = new Map<string, Map<string, SeenFile>>();
  /** The rules whose current run has made a file in the output folder. */
  const wrote = new Set<string>();
  /** For each rule, the failed runs in a row of each file, none of which wrote anything. */
  const failures = new Map<string, Map<string, number>>();
  let state: AutopilotState = { loaded: false, rules: [] };
  let polling: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  const emit = () => {
    state = { loaded: true, rules: [...views.values()].toSorted((a, b) => a.createdAt - b.createdAt) };
    for (const listener of listeners) listener();
  };

  const update = (id: string, changes: Partial<RuleView>) => {
    const view = views.get(id);
    if (!view) return;
    views.set(id, { ...view, ...changes });
    emit();
  };

  const outputOf = (rule: AutopilotRule) => {
    let folder = outputs.get(rule.id);
    if (!folder) {
      folder = noticingFiles(rule.output, () => wrote.add(rule.id));
      outputs.set(rule.id, folder);
    }
    return folder;
  };

  /**
   * The files of a run to remember, and those among them given up on. All of them, unless the run
   * failed before it wrote anything: running them again then cannot leave copies in the output
   * folder, so they are tried again, up to a limit.
   */
  const settle = (ruleId: string, run: SeenFile[], failed: boolean) => {
    const earlier = failures.get(ruleId);
    failures.delete(ruleId);
    if (!failed || wrote.has(ruleId)) return { done: run, givenUp: [] };
    const counts = new Map(run.map((file) => [keyOf(file), (earlier?.get(keyOf(file)) ?? 0) + 1]));
    failures.set(ruleId, counts);
    const givenUp = run.filter((file) => (counts.get(keyOf(file)) ?? 0) >= MAX_FAILED_RUNS);
    return { done: givenUp, givenUp };
  };

  /** One look at a rule's folder, running what is new or changed. */
  const pass = async (view: RuleView) => {
    if (!(await mayUseBoth(view, false))) {
      update(view.id, { status: "needs-permission" });
      return;
    }
    const saved = pipelineOf(view.pipelineId);
    if (!saved) {
      update(view.id, { status: "error", message: "The saved pipeline this rule runs was deleted." });
      return;
    }
    if (!saved.pipeline.nodes.some((node) => node.type === "output")) {
      update(view.id, { status: "error", message: "The pipeline has no Output node, so nothing would be saved." });
      return;
    }
    const seen = await store.seen(view.id);
    const listed = await listFiles(watched(view.source));
    const stable = settled(listed, looks.get(view.id));
    looks.set(view.id, remember(new Map(), listed));
    const { run, tooLarge, waiting } = pickNew(stable, seen);
    if (run.length === 0 && tooLarge.length === 0) {
      if (view.status === "error") update(view.id, { status: "watching", message: null });
      return;
    }
    update(view.id, { status: "running" });
    let result: PassResult = { written: 0, failed: 0, refused: 0 };
    wrote.delete(view.id);
    if (run.length > 0) {
      const files = await Promise.all(
        run.map(async (entry) => ({ file: await entry.getFile(), relativePath: entry.name })),
      );
      try {
        result = await runFiles(view.id, saved.pipeline, files, outputOf(view));
      } catch (reason) {
        result = { ...result, error: reason instanceof Error ? reason.message : "The run failed." };
      }
    }
    // A remembered file runs again once it changes.
    const { done, givenUp } = settle(view.id, run, Boolean(result.error));
    await store.saveSeen(view.id, remember(seen, [...done, ...tooLarge]));
    const notes = [
      result.error ?? null,
      givenUp.length > 0
        ? `${plural(givenUp.length, "file")} given up on after ${MAX_FAILED_RUNS} tries, to run again once changed`
        : null,
      result.refused > 0 ? `${plural(result.refused, "file")} the pipeline does not take` : null,
      tooLarge.length > 0 ? `${plural(tooLarge.length, "file")} over ${formatBytes(MAX_FILE_BYTES)} left alone` : null,
      waiting > 0 ? `${plural(waiting, "file")} waiting for the next look` : null,
    ].filter((note): note is string => note !== null);
    update(view.id, {
      // A rule that gave up watches on, so the next look keeps the message.
      status: result.error && givenUp.length === 0 ? "error" : "watching",
      lastRunAt: now(),
      lastFiles: run.length,
      lastWritten: result.written,
      lastFailed: result.failed,
      message: notes.length > 0 ? `${notes.join(". ")}.` : null,
    });
    track("autopilot_pass", {
      fileCount: run.length,
      tooLarge: tooLarge.length,
      written: result.written,
      failed: result.failed,
      ...(result.error ? { errorCode: "run_error" } : {}),
    });
  };

  const pollNow = async () => {
    // A snapshot: rules may be added or removed while a pass awaits.
    for (const view of Array.from(views.values())) {
      const current = views.get(view.id);
      if (!current || (current.status !== "watching" && current.status !== "error")) continue;
      try {
        await pass(current);
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : "The folder could not be read.";
        update(view.id, { status: "error", message });
      }
    }
  };

  /** Reads the rules. Folders the browser no longer lets the page use wait for `allow`. */
  const load = async () => {
    views.clear();
    for (const rule of await store.list()) {
      const status = rule.paused ? "paused" : (await mayUseBoth(rule, false)) ? "watching" : "needs-permission";
      views.set(rule.id, viewOf(rule, status));
    }
    emit();
  };

  /** Looks at every active rule's folder once. A look already under way is waited for. */
  const poll = () => {
    polling ??= pollNow().finally(() => {
      polling = null;
    });
    return polling;
  };

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    poll,
    /**
     * Adds a rule. The files already in the source folder count as seen, so only files added or
     * changed from now on run.
     */
    async add({
      pipelineId,
      source,
      output,
    }: {
      pipelineId: string;
      source: FileSystemDirectoryHandle;
      output: FileSystemDirectoryHandle;
    }) {
      if (views.size >= MAX_RULES) throw new Error(`Autopilot keeps up to ${MAX_RULES} rules.`);
      if (await source.isSameEntry(output)) {
        throw new Error("Choose another output folder: outputs in the source folder would run again.");
      }
      const rule: AutopilotRule = { id: createId(), pipelineId, source, output, paused: false, createdAt: now() };
      const existing = await listFiles(watched(source));
      await store.put(rule);
      await store.saveSeen(rule.id, remember(new Map(), existing));
      views.set(rule.id, viewOf(rule, "watching"));
      emit();
      track("autopilot_rule", { action: "add", ruleCount: views.size });
      return rule;
    },
    async remove(id: string) {
      await store.remove(id);
      views.delete(id);
      outputs.delete(id);
      looks.delete(id);
      wrote.delete(id);
      failures.delete(id);
      emit();
      track("autopilot_rule", { action: "remove", ruleCount: views.size });
    },
    async setPaused(id: string, paused: boolean) {
      const view = views.get(id);
      if (!view) return;
      await store.put({ ...ruleOf(view), paused });
      const status = paused ? "paused" : (await mayUseBoth(view, false)) ? "watching" : "needs-permission";
      update(id, { paused, status });
      track("autopilot_rule", { action: paused ? "pause" : "resume", ruleCount: views.size });
    },
    /** Asks the browser again for a rule's folders. Call it from a click. */
    async allow(id: string) {
      const view = views.get(id);
      if (!view) return;
      const allowed = await mayUseBoth(view, true);
      update(id, {
        status: allowed ? (view.paused ? "paused" : "watching") : "needs-permission",
        message: allowed ? null : "The browser did not allow the folders.",
      });
      track("autopilot_rule", { action: "allow", ruleCount: views.size });
    },
    /** Loads the rules and looks at their folders now and then, until `stop`. */
    async start(interval = POLL_INTERVAL_MS) {
      await load();
      clearInterval(timer);
      timer = setInterval(() => void poll(), interval);
      await poll();
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
  };
}

export type Autopilot = ReturnType<typeof createAutopilot>;
