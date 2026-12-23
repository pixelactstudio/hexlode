import { describe, expect, it } from "vite-plus/test";

import { createDraftStore } from "#/features/pipelines/draft";
import { openingAt } from "#/features/pipelines/opening";
import { createPipelineStore } from "#/features/pipelines/storage";
import { line, NEW_PIPELINE } from "#/features/pipelines/templates";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

const shop = { name: "Shop", pipeline: line([["files", "files"]]) };
const fresh = { ...NEW_PIPELINE, savedId: null, dirty: false };

function browser() {
  const shared = memoryStorage();
  const pipelines = createPipelineStore(memoryStorage());
  const tab = () => createDraftStore({ tab: memoryStorage(), browser: shared });
  return { pipelines, tab };
}

describe("what the Studio opens", () => {
  it("opens a new Studio on Files and Output, without the templates", () => {
    const { pipelines, tab } = browser();
    expect(openingAt(undefined, { drafts: tab(), pipelines, hasPipeline: false })).toEqual({
      load: fresh,
      offerTemplates: false,
      recovery: null,
    });
  });

  it("offers unsaved changes from another tab with the templates", () => {
    const { pipelines, tab } = browser();
    tab().write({ ...shop, savedId: null, dirty: true });
    expect(openingAt(undefined, { drafts: tab(), pipelines, hasPipeline: false })).toMatchObject({
      load: fresh,
      offerTemplates: true,
      recovery: { name: "Shop" },
    });
  });

  it("opens this tab's draft, or the saved pipeline at the address", () => {
    const { pipelines, tab } = browser();
    const drafts = tab();
    drafts.write({ ...shop, savedId: null, dirty: true });
    expect(openingAt(undefined, { drafts, pipelines, hasPipeline: false })).toEqual({
      load: { ...shop, savedId: null, dirty: true },
      offerTemplates: false,
      recovery: null,
    });
    const saved = pipelines.save(shop);
    expect(openingAt(saved.id, { drafts: tab(), pipelines, hasPipeline: false })).toMatchObject({
      load: { name: "Shop", savedId: saved.id, dirty: false },
      offerTemplates: false,
    });
  });

  it("keeps a pipeline already on the canvas and offers the templates over it", () => {
    const { pipelines, tab } = browser();
    expect(openingAt(undefined, { drafts: tab(), pipelines, hasPipeline: true })).toMatchObject({
      load: null,
      offerTemplates: true,
    });
  });

  it("says so with the templates when the saved pipeline at the address is gone", () => {
    const { pipelines, tab } = browser();
    expect(openingAt("gone", { drafts: tab(), pipelines, hasPipeline: false })).toMatchObject({
      load: fresh,
      offerTemplates: true,
    });
  });
});
