import { createFileRoute } from "@tanstack/react-router";
import { createFromSource } from "fumadocs-core/search/server";

import { source } from "#/features/docs/source";

const search = createFromSource(source, { language: "english" });

/** The docs' search index. The build writes it as a file. */
export const Route = createFileRoute("/docs-search.json")({
  server: { handlers: { GET: () => search.staticGET() } },
});
