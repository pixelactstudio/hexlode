/** The docs' pages and their tree, compiled from `content` by Fumadocs (ADR 0033). */
import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

export const docs = defineDocs({ dir: "src/features/docs/content" });

export const source = loader({ source: docs.toFumadocsSource(), baseUrl: "/docs" });
