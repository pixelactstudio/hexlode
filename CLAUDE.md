# Hexlode

Hexlode is a browser-local image-processing app with quick tools and a node-based Studio. Version 1
is local only.

## Before product or architecture work

- `idea.md` owns product scope and the node catalogue.
- `implementation.md` owns the phases, the active phase, the engine design and the testing rules.
  Work only on the active phase unless the user asks otherwise.
- `CONTEXT.md` is the glossary. Use its terms in code, UI text and docs.
- `docs/adr/` records decisions with their reasons. Read the matching ADR before changing the
  engine, codecs, storage, analytics, the pipeline file format or the dormant database code.

When the user changes a decision, update the document that owns it in the same change.

## Stack

TanStack Start (React 19, Vite, Nitro), TypeScript, React Flow, Astryx with Tailwind, Motion, jSquash
codecs in Web Workers, OPFS, PostHog and Sentry. Drizzle, PostgreSQL and Better Auth are dormant
until cloud work: keep them compiling and build version 1 features without them.

Use pnpm. Nothing runs on the local machine: no installs, builds, tests, type checks, linters,
formatters or dev servers. Every check runs in GitHub Actions, and CI commits formatting fixes and
lockfiles back to the branch. Commit with hooks disabled. Version 4 work follows
`docs/platform/contract.md`.

## Code

- Import from `src/` with the `#/` prefix.
- Put domain code in `src/features/<feature>/`. Routes compose features.
- Keep the engine and node logic in plain TypeScript with no React. Components subscribe to engine
  events.
- Run pixel work, decoding and encoding in Web Workers.
- Put a feature's limits and defaults in `constants.ts`, its contracts in `types.ts`, and its
  parsing in `validators.ts`.
- Move a helper to `src/lib` once two features use it.
- Send analytics only through the analytics module in `src/features/usage/`, with event properties
  limited to counts, timings, node types, settings and error codes.
- Keep words such as `analytics`, `tracking` and `sentry` out of file and folder names. Content
  blockers block matching URLs, and in dev one blocked module leaves every page unhydrated.
- `src/routeTree.gen.ts` and the files in `drizzle/` are generated. For schema changes, edit
  `src/db/schema.ts` and run `pnpm db:generate`.
- The theme's CSS and built object (`hexlode-theme.css`, `hexlode.js` and its `.d.ts` files in
  `src/features/theme/`) are generated too. Edit `hexlode-theme.ts`, then run `pnpm theme:build`.
- The share cards, app icons and favicon (`public/og/`, `public/icons/`, `public/favicon.ico`) are
  generated too. Edit a page's entry in `src/features/seo/constants.ts` or the template in
  `src/features/seo/share-card.tsx`, then run `pnpm seo:build` (ADR 0010). A new indexable page
  gets an entry in `SEO_PAGES` and uses `pageHead` in its route.
- Keep secrets in `.env.local`. `.env.example` holds placeholders only.

## Tests

- Work test first with the `tdd` skill. Every test must fail when the behaviour it covers is
  removed.
- Assert on real output: decode the produced file and check format, dimensions, pixels and
  metadata.
- Put tests in a `__tests__/` folder beside the code they cover.
- Add every new node to the node pair matrix.

## UI

Build every screen from Astryx components, and style only with component props and token-backed
Tailwind utilities such as `bg-surface`, `text-primary` and `rounded-lg`.

- Start a new screen with `pnpm exec astryx build "<idea>"`, then check props with
  `pnpm exec astryx component <Name>`. Use `pnpm exec astryx search "<thing>"` when unsure a
  component exists.
- Use AppShell or Layout for page frames, Table or List for dense data, Card for widgets and
  settings groups, and StatusDot or Token for status.
- Set colours, type and other tokens in `src/features/theme/hexlode-theme.ts`, then run
  `pnpm theme:build`. Every colour needs a light and a dark value.
- Style the Studio canvas with the same tokens and hide the React Flow attribution.
- Nest corners: an inner corner is the outer corner minus the padding between them, such as a
  `rounded-lg` (12px) card with 8px padding around `rounded` (4px) images. Astryx maps `rounded-xl`
  to the 28px page radius, so keep it off cards.
- Animate interface elements with Motion.

## Commits

Use Conventional Commits. Husky runs Biome on staged files and commitlint on the message.
