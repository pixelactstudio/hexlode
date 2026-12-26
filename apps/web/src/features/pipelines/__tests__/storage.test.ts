import { describe, expect, it } from "vite-plus/test";

import {
  createPipelineStore,
  PipelineStorageBlocked,
  PipelineStorageDamaged,
  PipelineStorageFull,
} from "#/features/pipelines/storage";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    values,
  };
}

const pipeline = { nodes: [], connections: [] };

describe("saved pipelines", () => {
  it("stores nothing until the user saves", () => {
    const storage = memoryStorage();
    const store = createPipelineStore(storage);
    expect(store.list()).toEqual([]);
    expect(storage.values.size).toBe(0);
  });

  it("says storage is blocked instead of seeming to save", () => {
    const store = createPipelineStore(undefined);
    expect(store.list()).toEqual([]);
    expect(() => store.save({ name: "Shop images", pipeline })).toThrow(PipelineStorageBlocked);
  });

  it("saves, updates, lists and deletes pipelines", () => {
    const storage = memoryStorage();
    const store = createPipelineStore(storage, () => 1_000);
    const saved = store.save({ name: "Shop images", pipeline });
    expect(store.list()).toEqual([saved]);
    const updated = store.save({ id: saved.id, name: "Shop", pipeline });
    expect(store.list()).toEqual([{ ...saved, name: "Shop" }]);
    expect(createPipelineStore(storage).get(saved.id)?.name).toBe("Shop");
    expect(updated.id).toBe(saved.id);
    store.remove(saved.id);
    expect(store.list()).toEqual([]);
  });

  it("counts the runs of a saved pipeline, across reloads and saves", () => {
    const storage = memoryStorage();
    const store = createPipelineStore(storage);
    const saved = store.save({ name: "Shop images", pipeline });
    expect(store.recordRun(saved.id)).toBe(1);
    expect(store.recordRun(saved.id)).toBe(2);
    store.save({ id: saved.id, name: "Shop", pipeline });
    expect(createPipelineStore(storage).recordRun(saved.id)).toBe(3);
  });

  it("counts nothing for a pipeline that is not saved", () => {
    const storage = memoryStorage();
    const store = createPipelineStore(storage);
    expect(store.recordRun("not-saved")).toBeUndefined();
    expect(storage.values.size).toBe(0);
  });

  it("refuses a save the browser has no room for and keeps the list as it was", () => {
    const storage = memoryStorage();
    const store = createPipelineStore(storage);
    const first = store.save({ name: "Small", pipeline });
    storage.setItem = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
    expect(() => store.save({ name: "With a large logo", pipeline })).toThrow(PipelineStorageFull);
    expect(store.list()).toEqual([first]);
  });

  it("tells subscribers when pipelines change", () => {
    const store = createPipelineStore(memoryStorage());
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.save({ name: "A", pipeline });
    unsubscribe();
    store.save({ name: "B", pipeline });
    expect(calls).toBe(1);
  });

  it("ignores damaged storage instead of failing", () => {
    const storage = memoryStorage();
    storage.setItem("hexlode:pipelines", "{broken");
    expect(createPipelineStore(storage).list()).toEqual([]);
  });

  it("keeps a pipeline another tab saved when this tab saves", () => {
    const storage = memoryStorage();
    const tabA = createPipelineStore(storage);
    const tabB = createPipelineStore(storage);
    expect(tabB.list()).toEqual([]);
    const first = tabA.save({ name: "From tab A", pipeline });
    const second = tabB.save({ name: "From tab B", pipeline });
    expect(createPipelineStore(storage).list()).toEqual([first, second]);
    expect(tabA.list()).toEqual([first, second]);
  });

  it("keeps a stable list while storage is unchanged", () => {
    const store = createPipelineStore(memoryStorage());
    store.save({ name: "A", pipeline });
    expect(store.list()).toBe(store.list());
  });

  it("tells subscribers when another tab changes the pipelines", () => {
    const storage = memoryStorage();
    let external: (() => void) | undefined;
    const store = createPipelineStore(storage, Date.now, (onChange) => {
      external = onChange;
    });
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    createPipelineStore(storage).save({ name: "Elsewhere", pipeline });
    external?.();
    expect(calls).toBe(1);
    expect(store.list()).toHaveLength(1);
  });

  it("never overwrites saved pipelines it cannot read", () => {
    for (const damaged of ["{broken", JSON.stringify([{ id: "x", name: "No pipeline" }])]) {
      const storage = memoryStorage();
      storage.setItem("hexlode:pipelines", damaged);
      const store = createPipelineStore(storage);
      expect(() => store.save({ name: "New", pipeline })).toThrow(PipelineStorageDamaged);
      expect(() => store.remove("x")).toThrow(PipelineStorageDamaged);
      expect(store.recordRun("x")).toBeUndefined();
      expect(storage.values.get("hexlode:pipelines")).toBe(damaged);
    }
  });

  it("keeps the tool of a pipeline through saving and reading back", () => {
    const storage = memoryStorage();
    const tool = { title: "Shop", pinned: [{ node: "resize", setting: "width", label: "Width" }] };
    const saved = createPipelineStore(storage).save({ name: "Shop", pipeline, tool });
    expect(saved).toMatchObject({ tool });
    expect(createPipelineStore(storage).get(saved.id)).toMatchObject({ tool });
    const plain = createPipelineStore(storage).save({ name: "Plain", pipeline });
    expect(plain).not.toHaveProperty("tool");
  });
});
