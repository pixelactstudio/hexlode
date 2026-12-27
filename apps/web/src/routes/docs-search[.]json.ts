import { createFileRoute } from "@tanstack/react-router";
import { createFromSource } from "fumadocs-core/search/server";
import { loader } from "fumadocs-core/source";

import { docs } from "#/features/docs/source";

const search = createFromSource(loader({ source: docs.toFumadocsSource(), baseUrl: "/docs" }), {
  language: "english",
});

/** The docs' search index. The build writes it as a file. */
export const Route = createFileRoute("/docs-search.json")({
  server: { handlers: { GET: () => search.staticGET() } },
});
