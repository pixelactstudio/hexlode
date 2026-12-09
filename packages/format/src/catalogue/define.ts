import type { z } from "zod";

import type { NodeCatalogueEntry } from "../types.ts";

type EntrySpec<S extends Record<string, unknown>> = Omit<
  NodeCatalogueEntry<S>,
  "defaults" | "parseSettings" | "hasInput" | "mode" | "cacheable"
> &
  Partial<Pick<NodeCatalogueEntry<S>, "hasInput" | "mode" | "cacheable">> & {
    schema: z.ZodType<S>;
  };

/** A catalogue entry whose settings are parsed, and defaulted, by its zod schema. */
export function defineEntry<S extends Record<string, unknown>>(spec: EntrySpec<S>): NodeCatalogueEntry<S> {
  const { schema } = spec;
  return {
    hasInput: true,
    mode: "each",
    cacheable: true,
    ...spec,
    defaults: schema.parse({}),
    parseSettings: (value) => schema.parse(value ?? {}),
  };
}
