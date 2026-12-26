/**
 * Autopilot's rules on folders in memory: only files added or changed after a rule starts run,
 * outputs never replace a file, and paused rules, folders that need permission again and deleted
 * pipelines run nothing.
 */
import { describe, expect, it } from "vite-plus/test";

import type { InputFile } from "@hexlode/core/images";
import type { NamedPipeline } from "@hexlode/format";
import type { FolderTarget } from "@hexlode/host-browser";

import { createAutopilot } from "#/features/autopilot/autopilot";
import type { RuleStore } from "#/features/autopilot/rule-store";
import type { AutopilotRule, PassResult, SeenFile } from "#/features/autopilot/types";

import { FakeFolder } from "./fake-folder";

function memoryStore(): RuleStore {
  const rules = new Map<string, AutopilotRule>();
  const seen = new Map<string, Map<string, SeenFile>>();
  return {
    list: () => Promise.resolve([...rules.values()]),
    put: (rule) => Promise.resolve(void rules.set(rule.id, rule)),
    remove: (id) => Promise.resolve(void (rules.delete(id) && seen.delete(id))),
    seen: (ruleId) => Promise.resolve(new Map(seen.get(ruleId))),
    saveSeen: (ruleId, files) => Promise.resolve(void seen.set(ruleId, new Map(files))),
  };
}

const PIPELINE: NamedPipeline = {
  name: "Upper",
  pipeline: {
    nodes: [
      { id: "files", type: "files", settings: {}, position: { x: 0, y: 0 } },
      { id: "output", type: "output", settings: {}, position: { x: 200, y: 0 } },
    ],
    connections: [{ id: "c", source: "files", sourcePort: "out", target: "output" }],
  },
};

/** Writes each file's text in capitals under its own name, the way Output nodes deliver. */
function upperRunner() {
  const runs: string[][] = [];
  const runFiles = async (_ruleId: string, _pipeline: unknown, files: InputFile[], output: FolderTarget) => {
    runs.push(files.map((file) => file.relativePath));
    for (const { file, relativePath } of files) {
      const handle = await output.getFileHandle(relativePath, { create: true });
      await new Blob([(await file.text()).toUpperCase()]).stream().pipeTo(await handle.createWritable());
    }
    return { written: files.length, failed: 0, refused: 0 } satisfies PassResult;
  };
  return { runs, runFiles };
}

/** Two looks: a file runs once it is the same at both. */
async function look(autopilot: ReturnType<typeof createAutopilot>) {
  await autopilot.poll();
  await autopilot.poll();
}

function setup(pipelineOf: (id: string) => NamedPipeline | undefined = () => PIPELINE) {
  const store = memoryStore();
  const runner = upperRunner();
  let time = 1000;
  const autopilot = createAutopilot({ store, pipelineOf, runFiles: runner.runFiles, now: () => time });
  return { store, runner, autopilot, tick: () => (time += 1000) };
}

describe("autopilot", () => {
  it("runs files added or changed after the rule starts, never writing over an output", async () => {
    const { autopilot, runner, tick } = setup();
    const source = new FakeFolder("Inbox").add("before.txt", "old", 1);
    const output = new FakeFolder("Done");
    await autopilot.add({ pipelineId: "saved", source: source.asHandle(), output: output.asHandle() });
    await look(autopilot);
    expect(runner.runs).toEqual([]);

    source.add("new.txt", "hello", 2);
    tick();
    await look(autopilot);
    expect(runner.runs).toEqual([["new.txt"]]);
    expect(await output.text("new.txt")).toBe("HELLO");
    expect(autopilot.getState().rules[0]).toMatchObject({
      status: "watching",
      lastRunAt: 2000,
      lastFiles: 1,
      lastWritten: 1,
      message: null,
    });

    source.add("new.txt", "hello again", 3);
    await look(autopilot);
    await look(autopilot);
    expect(runner.runs).toEqual([["new.txt"], ["new.txt"]]);
    expect(await output.text("new.txt")).toBe("HELLO");
    expect(await output.text("new-1.txt")).toBe("HELLO AGAIN");
    expect(output.files.has("before.txt")).toBe(false);
  });

  it("refuses an output folder that is the source folder", async () => {
    const { autopilot } = setup();
    const folder = new FakeFolder("Photos");
    await expect(
      autopilot.add({ pipelineId: "saved", source: folder.asHandle(), output: folder.asHandle() }),
    ).rejects.toThrow("Choose another output folder");
    expect(autopilot.getState().rules).toEqual([]);
  });

  it("waits for permission after a reload and runs nothing while paused", async () => {
    const { autopilot, runner, store } = setup();
    const source = new FakeFolder("Inbox");
    const output = new FakeFolder("Done");
    const rule = await autopilot.add({ pipelineId: "saved", source: source.asHandle(), output: output.asHandle() });

    // After a reload the browser asks again before the page may read the folders.
    source.permission = "prompt";
    const reloaded = createAutopilot({ store, pipelineOf: () => PIPELINE, runFiles: runner.runFiles });
    await reloaded.load();
    expect(reloaded.getState().rules.map((view) => view.status)).toEqual(["needs-permission"]);
    source.add("photo.txt", "x", 5);
    await reloaded.poll();
    expect(runner.runs).toEqual([]);

    await reloaded.allow(rule.id);
    await reloaded.setPaused(rule.id, true);
    expect(reloaded.getState().rules[0]?.status).toBe("paused");
    await reloaded.poll();
    expect(runner.runs).toEqual([]);

    await reloaded.setPaused(rule.id, false);
    await look(reloaded);
    expect(runner.runs).toEqual([["photo.txt"]]);
    expect((await store.list())[0]?.paused).toBe(false);
  });

  it("leaves a file alone while it is still being copied in", async () => {
    const { autopilot, runner } = setup();
    const source = new FakeFolder("Inbox");
    await autopilot.add({ pipelineId: "saved", source: source.asHandle(), output: new FakeFolder("Out").asHandle() });
    source.add("big.txt", "ha", 2);
    await autopilot.poll();
    source.add("big.txt", "half", 3);
    await autopilot.poll();
    expect(runner.runs).toEqual([]);
    await autopilot.poll();
    expect(runner.runs).toEqual([["big.txt"]]);
  });

  it("takes the files again after a run that failed as a whole", async () => {
    const results: PassResult[] = [
      { written: 0, failed: 0, refused: 0, error: "The engine did not load." },
      { written: 1, failed: 0, refused: 0 },
    ];
    const runs: string[][] = [];
    const autopilot = createAutopilot({
      store: memoryStore(),
      pipelineOf: () => PIPELINE,
      runFiles: async (_ruleId, _pipeline, files) => {
        runs.push(files.map((file) => file.relativePath));
        return results.shift() as PassResult;
      },
    });
    const source = new FakeFolder("Inbox");
    await autopilot.add({ pipelineId: "saved", source: source.asHandle(), output: new FakeFolder("Out").asHandle() });
    source.add("photo.txt", "x", 5);
    await look(autopilot);
    await look(autopilot);
    expect(runs).toEqual([["photo.txt"], ["photo.txt"]]);
  });

  it("does not run a batch again once a failed run has written part of it", async () => {
    const { autopilot, runner } = setup();
    const source = new FakeFolder("Inbox");
    const output = new FakeFolder("Out");
    output.failingWrite = 3;
    await autopilot.add({ pipelineId: "saved", source: source.asHandle(), output: output.asHandle() });
    source.add("a.txt", "a", 1).add("b.txt", "b", 2).add("c.txt", "c", 3);
    await look(autopilot);
    await look(autopilot);
    expect(runner.runs).toEqual([["a.txt", "b.txt", "c.txt"]]);
    expect([...output.files.keys()]).toEqual(["a.txt", "b.txt"]);
  });

  it("gives up after three failed runs that wrote nothing", async () => {
    let started = 0;
    const autopilot = createAutopilot({
      store: memoryStore(),
      pipelineOf: () => PIPELINE,
      runFiles: async () => {
        started += 1;
        return { written: 0, failed: 0, refused: 0, error: "The engine did not load." };
      },
    });
    const source = new FakeFolder("Inbox");
    await autopilot.add({ pipelineId: "saved", source: source.asHandle(), output: new FakeFolder("Out").asHandle() });
    source.add("photo.txt", "x", 5);
    await look(autopilot);
    await look(autopilot);
    await look(autopilot);
    expect(started).toBe(3);
    expect(autopilot.getState().rules[0]?.message).toContain("1 file given up on after 3 tries");
  });

  it("stops with a message when its pipeline was deleted", async () => {
    const { autopilot, runner } = setup(() => undefined);
    const source = new FakeFolder("Inbox");
    await autopilot.add({ pipelineId: "gone", source: source.asHandle(), output: new FakeFolder("Out").asHandle() });
    source.add("photo.txt", "x", 5);
    await autopilot.poll();
    expect(runner.runs).toEqual([]);
    expect(autopilot.getState().rules[0]).toMatchObject({
      status: "error",
      message: "The saved pipeline this rule runs was deleted.",
    });
  });
});
