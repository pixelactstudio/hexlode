# A static site on Cloudflare Pages

The web app is built into static files and hosted on Cloudflare Pages. TanStack Start prerenders
every page during the build, so the HTML, head tags, share cards and structured data are what the
server sent before, and there is no server code. This supersedes ADR 0008.

Since ADR 0031 the server had no data and no API: it rendered a fixed list of pages, read three
public settings and reported its own errors. A static host does the first from files, with a
global cache, previews for every branch and no machine to run or patch.

The self-hosting image stays, because idea.md promises one Docker image and people may run it. It
holds the same files behind nginx, on port 3000.

## How it works

- Pages are emitted as `convert.html` for `/convert`, so the addresses, without a trailing slash,
  stay what they were.
- The public settings are written in at build time. `robots.txt`, `sitemap.xml`,
  `manifest.webmanifest` and `version.json` are files of the build.
- A saved pipeline's tool, `/tools/<id>`, is known only to one browser. `_redirects` serves the app
  shell for it (ADR 0015). Pages applies a rule even where a file matches, so the rule matches only
  a UUID, four hyphens, which no built-in tool's address has.
- Every other unknown address gets `404.html` with status 404; under `/tools/`, a copy of the app
  shell. `404.html` holds only the frame, since its route (`routes/$.tsx`) is not rendered on the
  server: HTML rendered for one address does not hydrate at another.
- `apps/web/scripts/serve.ts` serves a build as Pages does, for the end-to-end tests, and
  `apps/web/nginx.conf` does the same in the image.

## Considered options

- **A Worker with static assets.** Cloudflare's newer path, and the same rules. It adds a
  `wrangler.jsonc`, a deploy step and a token in CI, where the Pages Git integration needs none. It
  is the way forward if the site ever needs server code.
- **Keeping the Node server on Dokploy.** A machine to run, patch and deploy for pages that do not
  change between releases.
- **A single-page app.** Search engines and link previews would get an empty page.

## Consequences

- A setting changes with a new build, not a restart. The published image carries no PostHog key,
  so a self-hosted copy that wants analytics builds its own.
- The server's error reports and logs are gone, with `@hexlode/server-reports`.
- `_redirects` and `_headers` are repeated in `nginx.conf`. The image's smoke test checks them.
