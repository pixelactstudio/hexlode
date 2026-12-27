# The docs are built with Fumadocs, inside the web app

The docs are MDX files that Fumadocs compiles and lays out, at `/docs` of the web app. They were a
few Markdown files shown by Astryx's `Markdown` component, with no sidebar, search or list of
headings. Building those ourselves would be a docs framework to maintain, and the other Damn Labs
products already use this one with TanStack Start.

## How it works

- `fumadocs-mdx` compiles `apps/web/src/features/docs/content` at build time. Pages are prerendered
  like every other page (ADR 0032), and each page's text is a file of its own that only the docs load.
- Fumadocs gives browsers only the pages' text. The build writes the pages' titles and order into the
  app, which builds the page tree from them, so the docs need no server function and open offline
  (ADR 0015).
- Search runs in the browser on `/docs-search.json`, an index the build writes. It needs a
  connection the first time.
- The site's top bar, footer and colour mode stay. Fumadocs' own are off, and its colour variables
  point at the Hexlode theme in `styles.css`.
- The SDK's drop zone runs live in the docs, from the workspace package. The service worker does not
  download its engine, since only that demo uses it.
- The guides at `/guides` moved into the docs. `_redirects` and `nginx.conf` send the old addresses
  there.

## Considered options

- **A separate docs site.** Its own deploy, header and theme to keep the same, and no links that open
  a pipeline in this tab's Studio.
- **Astryx components.** They match the rest of the site, but there is no docs layout, search index
  or MDX pipeline.

## Consequences

- The docs are the one part of the site not built from Astryx components. What they add of their own,
  such as pipeline examples, still is.
- Fumadocs' styles are in the site's one stylesheet, so its utilities and ours keep one order.
