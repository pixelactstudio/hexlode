import { describe, expect, it } from "vite-plus/test";

import { NODE_CATALOGUE } from "@hexlode/format";
import { productRegistry } from "@hexlode/core/nodes";

import { readCases, readSupport } from "#/cases";
import { runCase } from "#/run-case";

const support = readSupport();
const cases = readCases();

/** The node types a case uses that the browser engine does not run, by the support table. */
function notInBrowser(types: string[]) {
  return [...new Set(types.filter((type) => support.nodes[type]?.browser !== true))].toSorted();
}

const planned = cases.map((loaded) => ({
  loaded,
  missing: notInBrowser(loaded.pipeline.pipeline.nodes.map((node) => node.type)),
}));

describe("support.json", () => {
  it("lists every node type of the catalogue and nothing else", () => {
    const catalogued = NODE_CATALOGUE.list()
      .map((entry) => entry.type)
      .toSorted();
    expect(Object.keys(support.nodes).toSorted()).toEqual(catalogued);
  });

  it("says browser exactly for the node types the browser registry has", () => {
    const registered = productRegistry
      .list()
      .map((definition) => definition.type)
      .toSorted();
    const listed = Object.entries(support.nodes)
      .filter(([, entry]) => entry.browser)
      .map(([type]) => type)
      .toSorted();
    expect(listed).toEqual(registered);
  });

  it("gives a reason for every engine that does not run a node type", () => {
    const unexplained = Object.entries(support.nodes)
      .filter(([, entry]) => (!entry.browser || !entry.native) && !entry.reason?.trim())
      .map(([type]) => type);
    expect(unexplained).toEqual([]);
  });
});

describe("conformance cases in the browser engine", () => {
  it("has cases, and runs at least one", () => {
    expect(cases.length).toBeGreaterThan(0);
    expect(planned.some(({ missing }) => missing.length === 0)).toBe(true);
  });

  for (const { loaded, missing } of planned) {
    // A skipped case keeps the node types it waits for in its name, so the report says why.
    it.skipIf(missing.length > 0)(
      `${loaded.name}${missing.length === 0 ? "" : ` (needs ${missing.join(", ")})`}`,
      async () => {
        expect(await runCase(loaded)).toEqual([]);
      },
    );
  }
});
