# Deploying Hexlode

Hexlode is one Docker image, the web app (`apps/web`). Images are processed on the visitor's device,
so it needs no database and no other service. CI publishes the image to GitHub's container registry.
It never needs rebuilding to change a setting
([ADR 0008](./docs/adr/0008-one-image-configured-at-runtime.md)).

The hosted site runs on Dokploy, as described in [Production on Dokploy](#production-on-dokploy).
To run your own copy on any Docker host, see [Self-hosting](#self-hosting).

## The image

`ghcr.io/pixelactstudio/hexlode` is built for `linux/amd64` and `linux/arm64`, each on a native
runner, and scanned with Trivy before it is pushed. The `Release` workflow publishes it on every push
to `main`.

| Tag            | Updated                                                                                 |
| -------------- | --------------------------------------------------------------------------------------- |
| `main`         | On every push to `main`, released or not. Production runs this tag.                     |
| `latest`       | When the web app is released.                                                           |
| `1.2.3`, `1.2` | When the web app is released: merging the Release Please pull request tags it `v1.2.3`. |
| `sha-abc1234`  | On every build. Use it to pin or roll back to one commit.                               |

The container listens on port `3000`, runs as an unprivileged user, and answers `GET /api/health`
with `{"status":"ok","version":"…"}`. Its built-in health check calls that route.

## Production on Dokploy

Production is one Dokploy application, `https://hexlode.damnlabs.com`. Every push to `main` builds the
image and deploys it. The host is a proxied A record in the `damnlabs.com` Cloudflare zone, pointing
at the Dokploy server (SSL mode **Full**, **Always Use HTTPS** off so Let's Encrypt's HTTP challenge
reaches Traefik).

### 1. Let Dokploy pull the images

After the first run of the `Release` workflow, open the `hexlode` package on GitHub
(organisation → Packages → the package → Package settings) and set its visibility to **Public**. The repository is public, so nothing private is exposed.

To keep the package private instead, create a GitHub token with the `read:packages` scope and add
it in Dokploy under **Settings → Registry** (registry `ghcr.io`, your GitHub username, the token
as password). Then choose that registry in the application's **Advanced** tab.

### 2. The web app

**Create Service → Application**, **Docker** provider, image `ghcr.io/pixelactstudio/hexlode:main`.

On the **Environment** tab:

| Variable              | Value                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------- |
| `VITE_POSTHOG_KEY`    | The PostHog project key. Turns on cookieless analytics, error tracking and logs, in browsers and on the server. |
| `VITE_POSTHOG_HOST`   | The PostHog ingestion host, such as `https://eu.i.posthog.com`. Defaults to the US host.                        |
| `HEXLODE_ENVIRONMENT` | `production`. PostHog labels events, exceptions and logs with it.                                               |

Every variable is optional: without any, the app runs with analytics, error tracking and logs off.
The `VITE_*` values are public: they reach every visitor's browser, so never put
a secret in a variable that starts with `VITE_`. A change takes effect on the next deploy or
restart. The image sets `HEXLODE_VERSION` itself, and PostHog labels events, exceptions and logs
with it. `PORT` changes the port the server listens on, `3000` by default; change the domain's port
to match.

On the **Domains** tab, add `hexlode.damnlabs.com` with path `/`, container port `3000`, and HTTPS
on with a Let's Encrypt certificate. HTTPS is required: browsers only allow the file storage
Hexlode processes images in (the Origin Private File System) on secure pages.

### 3. Deploy without downtime

On the application's **Advanced** tab, under **Swarm Settings**, set **Update Config** so the new
container starts, and passes its health check, before the old one stops:

```json
{
  "Parallelism": 1,
  "Delay": 10000000000,
  "FailureAction": "rollback",
  "Monitor": 30000000000,
  "Order": "start-first"
}
```

Production also sets **Rollback Config** to `{"Parallelism": 1, "Order": "start-first"}`, a 1 GiB
memory limit and a 30 second stop grace period, so the server can send its last logs.

The image already has a health check. Only if you want to change its timing, set **Health
Check** (times are in nanoseconds). The image is distroless, with no shell or `curl`, so its
check runs Node directly:

```json
{
  "Test": [
    "CMD",
    "/nodejs/bin/node",
    "-e",
    "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
  ],
  "Interval": 15000000000,
  "Timeout": 5000000000,
  "StartPeriod": 20000000000,
  "Retries": 3
}
```

Then deploy, and open `https://hexlode.damnlabs.com/api/health` to see the running version.

### 4. Deploy on every push to main

Copy the application's deploy webhook from its **Deployments** tab in Dokploy and save it in GitHub
(**Settings → Environments → production**) as the secret `DOKPLOY_WEBHOOK_URL`. On every push to
`main`, once the image is built, the `Release` workflow calls it. The call is skipped with a notice
until the secret is set.

## PostHog

PostHog is the only service for analytics, error tracking and logs
([ADR 0030](./docs/adr/0030-posthog-for-error-tracking-and-logs.md)). The browser and the web server
report to the same project.

Hexlode sends PostHog cookieless events, so in the PostHog project turn on **cookieless server
hash mode** (**Project settings → Web analytics**) and **Discard client IP data**. Without the
first, PostHog answers `200 OK` and then drops the events. PostHog also answers `200 OK` for a
wrong project key, or for a key sent to the other region's host, so check that the key is the
project's and the host matches its region (`us` or `eu`).

PostHog receives:

- **Analytics.** `$pageview`, `$pageleave`, clicks, heatmaps and web vitals, which fill the Web
  analytics dashboard, and the app's own events, such as `run_started` and `node_added`, under
  **Activity → Events**.
- **Error tracking.** Uncaught errors and rejections in the browser, and errors from the web
  server's requests and server functions. Their messages lose file names and paths.
- **Logs.** Everything the web server writes to its console, the same lines Dokploy shows, and the
  warnings and errors the browser writes, with file names and paths removed. Filter by service:
  `hexlode-web` on the server, `posthog-browser-logs` in browsers.

What it leaves out:

- **People.** No person profiles, no cookies and no session replay. The server sends under one
  fixed id, never a visitor's.
- **Visitor IP addresses, headers, cookies and request bodies.** The server sends none of them, and
  **Discard client IP data** keeps PostHog from storing the address a request came from.
- **PostHog's own console messages**, such as its toolbar failing to load for a signed-in admin.
- **Redirects, not-found answers and visitors leaving.** A browser that closes a tab mid-request
  makes the server's read fail with `AbortError`; the server skips those instead of reporting them.

Every event, exception and log carries an `environment` label, `production` on the hosted site, so
a local run with a key stays out of the numbers: in **Project settings → Product analytics →
Filter out internal and test users**, add the filter `environment` **is not** `development` and turn
on **Enable this filter on all new insights**.

PostHog's onboarding snippet `posthog.capture(…)` does not work in the browser console, because the
app does not put PostHog on `window`; open a page with `?__posthog_debug=true` to see what PostHog
sends. If a content blocker stops PostHog, the app works the same without it.

Set up alerts in PostHog itself: **Error tracking → Alerts** for new or spiking issues, and log
alerts on `hexlode-web` errors.

### Readable stack traces

The web image build uploads the browser bundle's source maps to PostHog error tracking when it has
these values, then deletes every map from the image either way. Add them in GitHub under
**Settings → Secrets and variables → Actions**:

| Name                     | Kind               | Value                                                                                                 |
| ------------------------ | ------------------ | ----------------------------------------------------------------------------------------------------- |
| `POSTHOG_CLI_API_KEY`    | Secret             | A personal API key with **Error tracking: write**, from **Account settings → Personal API keys**.     |
| `POSTHOG_CLI_PROJECT_ID` | Variable           | The project id, from **Project settings → General**.                                                  |
| `POSTHOG_CLI_HOST`       | Variable, optional | PostHog's app host, `https://eu.posthog.com` for the EU region. Defaults to `https://us.posthog.com`. |

Without the key or the project id the image builds the same and PostHog shows minified stack
traces. A failed upload does not stop the build either.

## Rolling back

Change the image on the application's **General** tab to an earlier `sha-…` tag and deploy. Every
published tag is listed on the package's GitHub page. While an application is pinned to a `sha-…`
tag, the deploy after each push to `main` redeploys that same image. Switch back to `main` to
follow `main` again.

## Building on the server instead

Dokploy can also build the image from the repository (the **GitHub** or **Git** provider with the
**Dockerfile** build type). Set the Dockerfile path to `apps/web/Dockerfile` and
the build context to the repository root, because the image builds from the whole workspace. It works the same, but builds on the VPS, which takes CPU and memory from the
other apps there.

## Self-hosting

Run the published image:

```bash
docker run -p 3000:3000 -e VITE_POSTHOG_KEY=phc_… -e VITE_POSTHOG_HOST=https://eu.i.posthog.com \
  ghcr.io/pixelactstudio/hexlode:latest
```

Or build it from the repository with `compose.yaml`, whose settings come from `.env`:

```bash
git clone https://github.com/pixelactstudio/hexlode.git
cd hexlode
cp .env.example .env
docker compose up -d --build
```

Put a reverse proxy with HTTPS in front: browsers only allow the file storage Hexlode processes
images in on secure pages. To update, `git pull && docker compose up -d --build`.

## Secrets and settings in GitHub

Under **Settings → Secrets and variables → Actions**:

| Name                               | Kind                             | Used for                                                                                                                                            |
| ---------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOKPLOY_WEBHOOK_URL`              | Secret, `production` environment | Deploying the web app after every push to `main`.                                                                                                   |
| `POSTHOG_CLI_API_KEY`              | Secret, optional                 | Uploading the web app's source maps to PostHog error tracking.                                                                                      |
| `POSTHOG_CLI_PROJECT_ID`           | Variable, optional               | The PostHog project the source maps go to.                                                                                                          |
| `POSTHOG_CLI_HOST`                 | Variable, optional               | PostHog's app host for the upload. Defaults to `https://us.posthog.com`.                                                                            |
| `RELEASE_PLEASE_TOKEN`             | Secret                           | A fine-grained token with contents and pull requests write access, so CI runs on the release pull request.                                          |
| `NPM_TOKEN`                        | Secret                           | Sending `@hexlode/format` and `@hexlode/sdk` to npm. With a stage-only token, a maintainer approves each version on npmjs.com.                      |
| `TURBO_TOKEN`                      | Secret, optional                 | Turbo's remote cache. Runs on `main` write it; every other run only reads it.                                                                       |
| `TURBO_REMOTE_CACHE_SIGNATURE_KEY` | Secret, optional                 | Signing the remote cache. Runs on `main` sign what they upload and refuse unsigned artifacts. A long random string, such as `openssl rand -hex 32`. |
| `TURBO_TEAM`                       | Variable, optional               | The Turbo team the token belongs to.                                                                                                                |

### Environments

The `production` environment (**Settings → Environments**) must allow only `main`: under
**Deployment branches and tags**, choose **Selected branches and tags** and add `main`. Keep the
Dokploy webhook in that environment rather than in the repository's secrets. `release.yml`
runs its jobs on `main` only, and the environment rule keeps the webhook from any workflow run on
another branch as well.

Every check runs in GitHub Actions ([ADR 0019](./docs/adr/0019-checks-run-only-in-github-actions.md)).
Branch protection on `main` should require the `CI OK` check and the `Conventional title` check,
and the Renovate GitHub App should be installed for dependency updates.
