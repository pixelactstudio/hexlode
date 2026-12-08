import { describe, expect, it } from "vite-plus/test";

import { productRegistry } from "@hexlode/core/nodes";
import { TEMPLATES } from "#/features/pipelines/templates";
import { nodeChoices } from "#/features/studio/quick-add";
import { createStudioStore } from "#/features/studio/studio-store";

function blank() {
  const store = createStudioStore(productRegistry);
  const template = TEMPLATES.find((candidate) => candidate.id === "blank");
  if (!template) throw new Error("missing template");
  store.load({ name: "Untitled pipeline", pipeline: template.pipeline });
  return store;
}

const definitions = productRegistry.list();

describe("quick add choices", () => {
  it("lists every node but a second Files node, in catalogue order, before anything is typed", () => {
    const choices = nodeChoices(definitions, { query: "", hasFiles: true });
    expect(choices.map((choice) => choice.type)).toEqual(
      definitions.filter((definition) => definition.type !== "files").map((d) => d.type),
    );
    expect(nodeChoices(definitions, { query: "", hasFiles: false })[0].type).toBe("files");
  });

  it("puts nodes that fit the output first, then those that narrow it, then refused ones", () => {
    const store = blank();
    const convert = store.addNodeAfter("convert", "files", { x: 0, y: 0 })?.id as string;
    store.updateSettings(convert, { format: "webp" });
    const choices = nodeChoices(definitions, {
      query: "",
      hasFiles: true,
      checks: store.checksAfter(convert),
    });
    const statuses = choices.map((choice) => choice.check?.status);
    const firstRefused = statuses.indexOf("refused");
    expect(firstRefused).toBeGreaterThan(0);
    expect(statuses.slice(firstRefused).every((status) => status === "refused")).toBe(true);
    expect(choices.find((choice) => choice.type === "optimize-png")?.check).toMatchObject({
      status: "refused",
    });
    expect(choices.some((choice) => choice.type === "files")).toBe(false);

    const afterFiles = nodeChoices(definitions, {
      query: "",
      hasFiles: true,
      checks: store.checksAfter("files"),
    });
    const optimize = afterFiles.find((choice) => choice.type === "optimize-png");
    expect(optimize?.check?.status).toBe("narrows");
    const firstNarrowing = afterFiles.findIndex((choice) => choice.check?.status === "narrows");
    expect(firstNarrowing).toBeGreaterThan(0);
    expect(afterFiles.slice(0, firstNarrowing).every((choice) => choice.check?.status === "ok")).toBe(true);
    expect(afterFiles.slice(firstNarrowing).every((choice) => choice.check?.status === "narrows")).toBe(true);
  });

  it("finds nodes by name first and by description after", () => {
    const choices = nodeChoices(definitions, { query: "res", hasFiles: true });
    expect(choices[0].type).toBe("resize");
    expect(choices.map((choice) => choice.type)).toContain("responsive-set");
    expect(nodeChoices(definitions, { query: "zzzz", hasFiles: true })).toEqual([]);
    // A word in the description finds a node whose name does not have it.
    const byDescription = nodeChoices(definitions, { query: "transparency", hasFiles: true });
    expect(byDescription.map((choice) => choice.type)).toContain("filter");
  });
});
