<div align="center">
  <img src="./apps/web/public/hexlode-mark.svg" alt="Hexlode" width="64" height="64" />
  <h1>Hexlode</h1>
  <p>Open-source image processing that runs in your browser.</p>
</div>

<p align="center">
  <a href="https://github.com/pixelactstudio/hexlode/actions/workflows/ci.yml">
    <img src="https://github.com/pixelactstudio/hexlode/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <a href="https://github.com/pixelactstudio/hexlode/actions/workflows/codeql.yml">
    <img src="https://github.com/pixelactstudio/hexlode/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0 license" />
  </a>
</p>

Hexlode has quick tools for converting, compressing, resizing, cropping, rotating and stripping
metadata, and a node-based Studio for running many images through the same pipeline. Images are
processed on your device, without uploading them.

The same `.hexlode` pipeline file also runs as a tool page with a few pinned settings, inside other
websites' forms with `<hexlode-drop>`, on folders with Autopilot, and from the command line with
`hexlode`. An optional API adds accounts, API keys, the Hub for sharing pipelines and custom nodes,
Say it, which composes a pipeline from a description, and server runs on the native engine.

Use it at [hexlode.damnlabs.com](https://hexlode.damnlabs.com). Hexlode is made by [Damn Labs](https://damnlabs.com),
a [Pixelact Studio](https://pixelactstudio.com) product.

## Principles

- Process images on the user's device.
- Make the Studio canvas show real work: progress, results and errors.
- Never send image bytes, filenames, thumbnails or metadata to analytics.

## Layout

| Path          | What it holds                                                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/web`    | The web app: quick tools, the Studio, tool pages, Autopilot and the Hub.                                                                                                             |
| `apps/api`    | The API: accounts, API keys, the Hub, Say it and server runs. Hono on Bun, PostgreSQL.                                                                                               |
| `apps/action` | The GitHub Action that runs a pipeline with the `hexlode` command.                                                                                                                   |
| `packages/`   | Shared TypeScript: the pipeline format, the browser engine, Drop, the API contract, the database, auth, testing helpers and the conformance cases.                                   |
| `crates/`     | The native engine in Rust, its codecs, the custom node host and SDK, the Node-API binding for server runs, and the `hexlode` command (`run`, `validate`, `inspect`, `watch`, `mcp`). |
| `tooling/`    | Shared TypeScript and Vite+ configuration.                                                                                                                                           |

The product is described in [idea.md](./idea.md), the plan in
[implementation.md](./implementation.md), the vocabulary in [CONTEXT.md](./CONTEXT.md) and the
decisions in [docs/adr/](./docs/adr/).

## Checks

Hexlode is a pnpm and Turbo monorepo on [Vite+](https://viteplus.dev) with a Cargo workspace beside
it. Every check runs in GitHub Actions, never on a developer's machine, and there are no git hooks:
CI formats, fixes lint, regenerates generated files and refreshes the lockfiles, then commits them
back to the branch. The root `package.json` scripts (`build`, `check-types`, `lint`, `format`,
`test:unit`, `test:browser`, `test:integration`, `test:e2e`) are what CI calls.

## Self-hosting

`compose.yaml` builds and runs the web app (port 3000), the API (port 8787) and PostgreSQL 17 on one
machine. Copy `.env.example` to `.env`, fill it in, then:

```bash
docker compose up -d --build
```

Put a reverse proxy with HTTPS in front of both: browsers allow the file storage Hexlode processes
images in only on secure pages, and session cookies need HTTPS too. The web app also runs alone,
without the API:

```bash
docker run -p 3000:3000 ghcr.io/pixelactstudio/hexlode:latest
```

CI publishes `ghcr.io/pixelactstudio/hexlode` and `ghcr.io/pixelactstudio/hexlode-api` for x86 and
ARM. [DEPLOY.md](./DEPLOY.md) covers Dokploy, every variable, zero-downtime updates and the
release workflow.

## License

[Apache License 2.0](./LICENSE). Copyright 2026 Dev Talan. The jSquash codecs keep their own
licences, listed in `apps/web/node_modules/@jsquash/*/LICENSE` and bundled with the app. The native
codecs' licences are listed in [ADR 0021](./docs/adr/0021-native-codecs.md).

An open-source project by [Pixelact Studio](https://pixelactstudio.com).
