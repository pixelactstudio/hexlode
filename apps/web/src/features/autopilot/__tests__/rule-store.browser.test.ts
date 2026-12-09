import { describe, expect, it } from "vite-plus/test";

import { AUTOPILOT_DB } from "#/features/autopilot/constants";
import { openRuleStore } from "#/features/autopilot/rule-store";
import type { AutopilotRule } from "#/features/autopilot/types";

function deleteDatabase() {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(AUTOPILOT_DB);
    request.addEventListener("success", () => resolve());
    request.addEventListener("error", () => reject(request.error ?? new Error("Not deleted")));
  });
}

/** IndexedDB keeps folder handles; plain records with their shape stand in for them here. */
const folder = (name: string) => ({ kind: "directory", name }) as unknown as FileSystemDirectoryHandle;

const rule = (id: string, createdAt: number): AutopilotRule => ({
  id,
  pipelineId: "pipeline",
  source: folder("Inbox"),
  output: folder("Done"),
  paused: false,
  createdAt,
});

describe("autopilot rule store", () => {
  it("keeps rules and the files each saw, and removes both together", async () => {
    await deleteDatabase();
    const store = await openRuleStore();
    await store.put(rule("b", 2));
    await store.put(rule("a", 1));
    await store.saveSeen("a", new Map([["x.jpg", { name: "x.jpg", size: 3, lastModified: 4 }]]));

    const reopened = await openRuleStore();
    expect((await reopened.list()).map(({ id, source }) => [id, source.name])).toEqual([
      ["a", "Inbox"],
      ["b", "Inbox"],
    ]);
    expect([...(await reopened.seen("a")).values()]).toEqual([{ name: "x.jpg", size: 3, lastModified: 4 }]);

    await reopened.remove("a");
    expect((await reopened.list()).map(({ id }) => id)).toEqual(["b"]);
    expect((await reopened.seen("a")).size).toBe(0);
  });

  it("leaves out records that do not parse", async () => {
    await deleteDatabase();
    const store = await openRuleStore();
    await store.put(rule("good", 1));
    await store.put({ ...rule("bad", 2), source: "not a folder" as unknown as FileSystemDirectoryHandle });
    expect((await store.list()).map(({ id }) => id)).toEqual(["good"]);
    // Damaged lists of seen files read as empty, so the rule treats files as new rather than failing.
    const raw = await openRuleStore();
    await raw.saveSeen("good", new Map([["", { name: "", size: -1, lastModified: 0 }]]));
    expect((await raw.seen("good")).size).toBe(0);
  });
});
