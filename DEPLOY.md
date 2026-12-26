# Deploying Hexlode

The web app (`apps/web`) is a static website: every page is prerendered when it is built, and there
is no server code, database or other service
([ADR 0032](./docs/adr/0032-a-static-site-on-cloudflare-pages.md)). Images are processed on the
visitor's device.

The hosted site, `https://hexlode.damnlabs.com`, runs on Cloudflare Pages. To run your own copy, see
[Self-hosting](#self-hosting).

## Production on Cloudflare Pages

The Pages project `hexlode` is connected to this repository, so Cloudflare builds and deploys it.
Every branch gets a preview at `<branch>.hexlode.pages.dev`.

| Setting                | Value                              |
| ---------------------- | ---------------------------------- |
| Build command          | `pnpm --filter @hexlode/web build` |
| Build output directory | `apps/web/.output/public`          |
| Root directory         | the repository root                |

Build environment variables, set for production and preview:

| Variable                           | Value                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `VITE_POSTHOG_KEY`                 | The PostHog project key. Turns on cookieless analytics, error tracking and logs.                       |
| `VITE_POSTHOG_HOST`                | The PostHog ingestion host, such as `https://eu.i.posthog.com`. Defaults to the US host.               |
| `HEXLODE_ENVIRONMENT`              | `production` for production, `preview` for previews. Anything but `production` asks not to be indexed. |
| `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD` | `1`. The build needs no browser.                                                                       |
| `SKIP_ENV_VALIDATION`              | `1`                                                                                                    |
| `POSTHOG_CLI_API_KEY`              | Optional secret: a personal API key with **Error tracking: write**. Uploads source maps.               |
| `POSTHOG_CLI_PROJECT_ID`           | Optional: the project id, from **Project settings → General**.                                         |
| `POSTHOG_CLI_HOST`                 | Optional: PostHog's app host, `https://eu.posthog.com` for the EU region.                              |

Every value is written into the site as it is built, so a change takes effect on the next build.
The `VITE_*` values are public: never put a secret in one.

The build names itself after the web app's version and the commit, such as `0.5.0+1a2b3c4`, from
`CF_PAGES_COMMIT_SHA`. PostHog labels events and errors with it, and
`https://hexlode.damnlabs.com/version.json` shows the deployed one.

How Pages serves the build:

- A page is one file, `convert.html` for `/convert`, so addresses have no trailing slash.
- `apps/web/public/_redirects` sends retired tools to the Studio and serves the app shell for a
  saved pipeline's tool, `/tools/<id>`. Its rules apply even where a file matches.
- Any other address without a file gets the nearest `404.html` with status 404. Under `/tools/`
  that is a copy of the app shell, made by `apps/web/scripts/finish-build.ts`.
- `apps/web/public/_headers` caches `/assets/` for a year, has `/sw.js` checked on every load and
  sets the security headers.
- The build fails if a file is over 25 MiB, which Pages refuses.

`pnpm --filter @hexlode/web start` serves a build locally the same way, and the end-to-end tests
use it.

### Rolling back

In the Pages project, open **Deployments**, choose an earlier production deployment and **Rollback
to this deployment**.

## The self-hosting image

`ghcr.io/pixelactstudio/hexlode` holds the same build behind nginx, for `linux/amd64` and
`linux/arm64`, each built on a native runner and scanned with Trivy before it is pushed. The
`Release` workflow publishes it on every push to `main`.

| Tag            | Updated                                                                                 |
| -------------- | --------------------------------------------------------------------------------------- |
| `main`         | On every push to `main`, released or not.                                               |
| `latest`       | When the web app is released.                                                           |
| `1.2.3`, `1.2` | When the web app is released: merging the Release Please pull request tags it `v1.2.3`. |
| `sha-abc1234`  | On every build. Use it to pin or roll back to one commit.                               |

The container listens on port `3000`, runs as an unprivileged user, serves `GET /version.json` and
has a health check that calls it.

## Self-hosting

Run the published image:

```bash
docker run -p 3000:3000 ghcr.io/pixelactstudio/hexlode:latest
```

The published image is built without a PostHog key, so it sends nothing. A static site's settings
are fixed when it is built: to use your own PostHog project, build the image from the repository,
with the settings in `.env`:

```bash
git clone https://github.com/pixelactstudio/hexlode.git
cd hexlode
cp .env.example .env
docker compose up -d --build
```

Put a reverse proxy with HTTPS in front: browsers only allow the file storage Hexlode processes
images in (the Origin Private File System) on secure pages. To update,
`git pull && docker compose up -d --build`.

## PostHog

PostHog is the only service for analytics, error tracking and logs
([ADR 0030](./docs/adr/0030-posthog-for-error-tracking-and-logs.md)). Only the browser reports.

Hexlode sends PostHog cookieless events, so in the PostHog project turn on **cookieless server
hash mode** (**Project settings → Web analytics**) and **Discard client IP data**. Without the
first, PostHog answers `200 OK` and then drops the events. PostHog also answers `200 OK` for a
wrong project key, or for a key sent to the other region's host, so check that the key is the
project's and the host matches its region (`us` or `eu`).

PostHog receives:

- **Analytics.** `$pageview`, `$pageleave`, clicks, heatmaps and web vitals, which fill the Web
  analytics dashboard, and the app's own events, such as `run_started` and `node_added`, under
  **Activity → Events**.
- **Error tracking.** Uncaught errors and rejections, render errors, engine and preview workers that
  crash, and the errors Hexlode catches that point at a bug or a broken browser. Each says where it
  came from (`source`, `surface`, `nodeType`). Messages lose file names and paths.
- **Logs.** The warnings and errors the browser writes, with file names and paths removed, under the
  service `posthog-browser-logs`.

What it leaves out:

- **People.** No person profiles, no cookies and no session replay.
- **PostHog's own console messages**, such as its toolbar failing to load for a signed-in admin.
- **Expected failures**, such as a damaged image. A run counts them; they are not errors.

Every event and exception carries an `environment` label, `production` on the hosted site and
`preview` on previews, so they stay out of the numbers: in **Project settings → Product analytics →
Filter out internal and test users**, add the filter `environment` **is** `production` and turn on
**Enable this filter on all new insights**.

PostHog's onboarding snippet `posthog.capture(…)` does not work in the browser console, because the
app does not put PostHog on `window`; open a page with `?__posthog_debug=true` to see what PostHog
sends. If a content blocker stops PostHog, the app works the same without it.

Set up alerts in PostHog itself: **Error tracking → Alerts** for new or spiking issues.

### Readable stack traces

The build writes source maps, uploads them to PostHog error tracking when `POSTHOG_CLI_API_KEY` and
`POSTHOG_CLI_PROJECT_ID` are set, and then deletes every map, so none is published. Without them,
PostHog shows minified stack traces. A failed upload does not stop the build.

## Secrets and settings in GitHub

Under **Settings → Secrets and variables → Actions**:

| Name                               | Kind               | Used for                                                                                                                                            |
| ---------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RELEASE_PLEASE_TOKEN`             | Secret             | A fine-grained token with contents and pull requests write access, so CI runs on the release pull request.                                          |
| `NPM_TOKEN`                        | Secret             | Sending `@hexlode/format` and `@hexlode/sdk` to npm. With a stage-only token, a maintainer approves each version on npmjs.com.                      |
| `TURBO_TOKEN`                      | Secret, optional   | Turbo's remote cache. Runs on `main` write it; every other run only reads it.                                                                       |
| `TURBO_REMOTE_CACHE_SIGNATURE_KEY` | Secret, optional   | Signing the remote cache. Runs on `main` sign what they upload and refuse unsigned artifacts. A long random string, such as `openssl rand -hex 32`. |
| `TURBO_TEAM`                       | Variable, optional | The Turbo team the token belongs to.                                                                                                                |

Every check runs in GitHub Actions ([ADR 0019](./docs/adr/0019-checks-run-only-in-github-actions.md)).
Branch protection on `main` should require the `CI OK` check and the `Conventional title` check,
and the Renovate GitHub App should be installed for dependency updates.
