# Deploying Hexlode

Hexlode is two Docker images. The web app (`apps/web`) is everything a visitor uses and works on its
own: without an API, images are processed on the visitor's device and the Hub, sign-in and Say it
stay hidden. The API (`apps/api`) adds accounts, the Hub, API keys and Say it, and
needs PostgreSQL. CI publishes both images to GitHub's container registry. They never need
rebuilding to change a setting ([ADR 0008](./docs/adr/0008-one-image-configured-at-runtime.md)).

The hosted site runs on Dokploy, as described in [Production on Dokploy](#production-on-dokploy).
To run your own copy on any Docker host, see [Self-hosting with Docker Compose](#self-hosting-with-docker-compose).

## The images

Both are built for `linux/amd64` and `linux/arm64`, each on a native runner, and scanned with Trivy
before they are pushed. The `Release` workflow publishes them on every push to `main`.

| Image                                | App | Port   | Health route      |
| ------------------------------------ | --- | ------ | ----------------- |
| `ghcr.io/pixelactstudio/hexlode`     | web | `3000` | `GET /api/health` |
| `ghcr.io/pixelactstudio/hexlode-api` | API | `8787` | `GET /health`     |

| Tag            | Updated                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `main`         | On every push to `main`, released or not. Production runs this tag.                                                    |
| `latest`       | When that app is released.                                                                                             |
| `1.2.3`, `1.2` | When that app is released: merging the Release Please pull request tags the web app `v1.2.3` and the API `api-v1.2.3`. |
| `sha-abc1234`  | On every build. Use it to pin or roll back to one commit.                                                              |

The web container listens on port `3000`, runs as an unprivileged user, and answers
`GET /api/health` with `{"status":"ok","version":"…"}`. Its built-in health check calls that route.
The API container listens on port `8787`, applies its database migrations when it starts, then
answers `GET /health`.

## Production on Dokploy

Production is one Dokploy project with three services: PostgreSQL, the API and the web app. Every
push to `main` builds both images and deploys them to production once both are built, the API
first, since it migrates the database as it starts. Both hosts are proxied A records in the
`damnlabs.com` Cloudflare zone, pointing at the Dokploy server (SSL mode **Full**, **Always Use
HTTPS** off so Let's Encrypt's HTTP challenge reaches Traefik).

| Service    | Dokploy service                      | Image                                       | Address                            |
| ---------- | ------------------------------------ | ------------------------------------------- | ---------------------------------- |
| PostgreSQL | **Database → PostgreSQL**, version 17 | none                                        | internal only                      |
| API        | **Application**, Docker provider     | `ghcr.io/pixelactstudio/hexlode-api:main`   | `https://hexlode-api.damnlabs.com` |
| Web        | **Application**, Docker provider     | `ghcr.io/pixelactstudio/hexlode:main`       | `https://hexlode.damnlabs.com`     |

### 1. Let Dokploy pull the images

After the first run of the `Release` workflow, open the `hexlode` and `hexlode-api` packages on
GitHub (organisation → Packages → the package → Package settings) and set their visibility to
**Public**. The repository is public, so nothing private is exposed.

To keep the packages private instead, create a GitHub token with the `read:packages` scope and add
it in Dokploy under **Settings → Registry** (registry `ghcr.io`, your GitHub username, the token
as password). Then choose that registry in each application's **Advanced** tab.

### 2. PostgreSQL

In the Dokploy project: **Create Service → Database → PostgreSQL**, version 17. Leave it without an
external port, so only the project's services reach it, and copy its **Internal Connection URL**.
On its **Backups** tab, back it up daily to an S3-compatible destination and keep the last 14.

### 3. The API

**Create Service → Application**. On the **General** tab choose the **Docker** provider, enter
`ghcr.io/pixelactstudio/hexlode-api:main` as the image and save.

On the **Environment** tab, set what `apps/api/.env.example` describes. Production needs:

| Variable             | Value                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`       | PostgreSQL's internal connection URL, so traffic stays on the VPS.                                     |
| `BETTER_AUTH_URL`    | `https://hexlode-api.damnlabs.com`                                                                     |
| `BETTER_AUTH_SECRET` | At least 32 random characters, for example from `openssl rand -base64 32`.                             |
| `WEB_ORIGINS`        | `https://hexlode.damnlabs.com`                                                                         |
| `CLIENT_IP_HEADER`   | `cf-connecting-ip`, the visitor's address as Cloudflare sets it. See below.                            |
| `POSTHOG_KEY`        | The PostHog project key. Turns on error tracking and logs for the API.                                 |
| `POSTHOG_HOST`       | The PostHog ingestion host, such as `https://eu.i.posthog.com`. Defaults to the US host.               |

Sign-in with GitHub and Google and Say it (`ANTHROPIC_API_KEY`) are each off until their variables
are set. Server runs (`POST /v1/runs`) are off unless `HEXLODE_RUNS_ENABLED=true`; the image carries
the native engine and sets `HEXLODE_NAPI_PATH` itself
([ADR 0024](./docs/adr/0024-server-runs-are-opt-in.md)). Keep `NODE_ENV=production`, which the
image sets, so Better Auth's own sign-in limits stay on.

The API limits requests by the caller's address. Cloudflare sits in front of Traefik, and Traefik
trusts no forwarded headers, so it replaces `X-Forwarded-For` with the Cloudflare edge's address:
every visitor would share one limit. Cloudflare's `CF-Connecting-IP` carries the visitor's address
instead, and it can be trusted only if nobody can reach Traefik around Cloudflare. So the API's
domain only admits Cloudflare's ranges, through a Traefik middleware in
`/etc/dokploy/traefik/dynamic/hexlode-cloudflare-only.yml` (Dokploy: **Settings → Traefik File
System**):

```yaml
http:
  middlewares:
    hexlode-cloudflare-only:
      ipAllowList:
        sourceRange:
          # Every range from https://www.cloudflare.com/ips-v4 and /ips-v6, one per line.
          - "173.245.48.0/20"
```

Refresh the list when Cloudflare changes its ranges. Without Cloudflare in front, use
`x-forwarded-for` with `CLIENT_IP_TRUSTED_PROXIES=1` instead (Traefik appends the address it saw),
and drop the middleware.

On the **Domains** tab, add `hexlode-api.damnlabs.com` with path `/`, container port `8787`, HTTPS
on with a Let's Encrypt certificate, and the middleware `hexlode-cloudflare-only@file`.

### 4. The web app

**Create Service → Application**, **Docker** provider, image `ghcr.io/pixelactstudio/hexlode:main`.

On the **Environment** tab:

| Variable              | Value                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `VITE_POSTHOG_KEY`    | The PostHog project key. Turns on cookieless analytics, error tracking and logs, in browsers and on the server. |
| `VITE_POSTHOG_HOST`   | The PostHog ingestion host, such as `https://eu.i.posthog.com`. Defaults to the US host.                 |
| `VITE_API_URL`        | `https://hexlode-api.damnlabs.com`. Turns on the Hub, sign-in and Say it. Unset runs without an API.     |
| `HEXLODE_ENVIRONMENT` | `production`. PostHog labels events, exceptions and logs with it.                                        |

Every variable is optional: without any, the app runs with analytics, error tracking and logs off
and without an API. The `VITE_*` values are public: they reach every visitor's browser, so never put
a secret in a variable that starts with `VITE_`. A change takes effect on the next deploy or
restart. The image sets `HEXLODE_VERSION` itself, and PostHog labels events, exceptions and logs
with it. `PORT` changes the port the server listens on, `3000` by default; change the domain's port
to match.

On the **Domains** tab, add `hexlode.damnlabs.com` with path `/`, container port `3000`, and HTTPS
on with a Let's Encrypt certificate. HTTPS is required: browsers only allow the file storage
Hexlode processes images in (the Origin Private File System) on secure pages.

### 5. Deploy without downtime

On each application's **Advanced** tab, under **Swarm Settings**, set **Update Config** so the new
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
memory limit and a 30 second stop grace period, so the servers can send their last logs.

Both images already have a health check. Only if you want to change its timing, set **Health
Check** (times are in nanoseconds). The web image is distroless, with no shell or `curl`, so its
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

Then deploy the API, then the web app. Open `https://hexlode.damnlabs.com/api/health` and
`https://hexlode-api.damnlabs.com/health` to see the running versions.

### 6. Deploy on every push to main

Copy each application's deploy webhook from its **Deployments** tab in Dokploy and save it in
GitHub (**Settings → Environments → production**) as a secret:

| Application | Secret                    |
| ----------- | ------------------------- |
| API         | `DOKPLOY_API_WEBHOOK_URL` |
| Web         | `DOKPLOY_WEBHOOK_URL`     |

On every push to `main`, once both images are built, the `Release` workflow calls the API's
webhook, then the web app's. Each call is skipped with a notice until its secret is set. The API
applies pending migrations as it starts, so a deploy that adds a migration needs nothing else.

## PostHog

PostHog is the only service for analytics, error tracking and logs
([ADR 0030](./docs/adr/0030-posthog-for-error-tracking-and-logs.md)). The browser, the web server and
the API all report to the same project.

Hexlode sends PostHog cookieless events, so in the PostHog project turn on **cookieless server
hash mode** (**Project settings → Web analytics**) and **Discard client IP data**. Without the
first, PostHog answers `200 OK` and then drops the events. PostHog also answers `200 OK` for a
wrong project key, or for a key sent to the other region's host, so check that the key is the
project's and the host matches its region (`us` or `eu`).

PostHog receives:

- **Analytics.** `$pageview`, `$pageleave`, clicks, heatmaps and web vitals, which fill the Web
  analytics dashboard, and the app's own events, such as `run_started` and `node_added`, under
  **Activity → Events**.
- **Error tracking.** Uncaught errors and rejections in the browser, errors from the web server's
  requests and server functions, and the API's unexpected errors, the 5xx ones. Browser and web
  server exceptions lose file names and paths from their messages; the API's messages are withheld,
  as its logs leave them out. API exceptions carry the request id, route, status and revision.
- **Logs.** Everything the web server writes to its console and every line the API logs, the same
  lines Dokploy shows, and the warnings and errors the browser writes, with file names and paths
  removed. Filter by service: `hexlode-web` and `hexlode-api` on the servers,
  `posthog-browser-logs` in browsers.

What it leaves out:

- **People.** No person profiles, no cookies and no session replay. The servers send under one
  fixed id per service, never a visitor's.
- **Visitor IP addresses, headers, cookies and request bodies.** The servers send none of them, and
  **Discard client IP data** keeps PostHog from storing the address a request came from.
- **PostHog's own console messages**, such as its toolbar failing to load for a signed-in admin.
- **Redirects, not-found answers and visitors leaving.** A browser that closes a tab mid-request
  makes the server's read fail with `AbortError`; the servers skip those instead of reporting them.

Every event, exception and log carries an `environment` label, `production` on the hosted site, so
a local run with a key stays out of the numbers: in **Project settings → Product analytics →
Filter out internal and test users**, add the filter `environment` **is not** `development` and turn
on **Enable this filter on all new insights**.

PostHog's onboarding snippet `posthog.capture(…)` does not work in the browser console, because the
app does not put PostHog on `window`; open a page with `?__posthog_debug=true` to see what PostHog
sends. If a content blocker stops PostHog, the app works the same without it.

Set up alerts in PostHog itself: **Error tracking → Alerts** for new or spiking issues, and log
alerts on `hexlode-api` errors.

### Readable stack traces

The web image build uploads the browser bundle's source maps to PostHog error tracking when it has
these values, then deletes every map from the image either way. Add them in GitHub under
**Settings → Secrets and variables → Actions**:

| Name                     | Kind               | Value                                                                                             |
| ------------------------ | ------------------ | ------------------------------------------------------------------------------------------------- |
| `POSTHOG_CLI_API_KEY`    | Secret             | A personal API key with **Error tracking: write**, from **Account settings → Personal API keys**. |
| `POSTHOG_CLI_PROJECT_ID` | Variable           | The project id, from **Project settings → General**.                                              |
| `POSTHOG_CLI_HOST`       | Variable, optional | PostHog's app host, `https://eu.posthog.com` for the EU region. Defaults to `https://us.posthog.com`. |

Without the key or the project id the image builds the same and PostHog shows minified stack
traces. A failed upload does not stop the build either.

## Rolling back

Change the image on the application's **General** tab to an earlier `sha-…` tag and deploy. Every
published tag is listed on the package's GitHub page. While an application is pinned to a `sha-…`
tag, the deploy after each push to `main` redeploys that same image. Switch back to `main` to
follow `main` again.

## Building on the server instead

Dokploy can also build an image from the repository (the **GitHub** or **Git** provider with the
**Dockerfile** build type). Set the Dockerfile path to `apps/web/Dockerfile` or
`apps/api/Dockerfile` and the build context to the repository root, because both images build from
the whole workspace. It works the same, but builds on the VPS, which takes CPU and memory from the
other apps there.

## Self-hosting with Docker Compose

`compose.yaml` at the repository root builds the web app and the API from the repository and runs
them with PostgreSQL 17:

```bash
git clone https://github.com/pixelactstudio/hexlode.git
cd hexlode
cp .env.example .env
docker compose up -d --build
```

`.env.example` lists every variable with a one-line comment: the database's user and password, the
API's secret and public addresses, and the web app's public settings. Docker Compose reads `.env`. The database keeps its
data in a named volume, so `docker compose down` keeps it and `docker compose down --volumes`
deletes it. Put a reverse proxy with HTTPS in front of both apps: browsers only allow the file
storage Hexlode processes images in on secure pages, and session cookies need HTTPS too.

The API limits requests by the caller's address. Behind the proxy every request comes from the
proxy, so tell the API which header holds the caller's address: set `CLIENT_IP_HEADER` to
`x-forwarded-for` when the proxy appends the address it received the request from to that header
(Caddy, Traefik and nginx with `proxy_add_x_forwarded_for` do), or to `x-real-ip` when the proxy
overwrites that one with it (nginx with `proxy_set_header X-Real-IP $remote_addr`). With
`x-forwarded-for`, the API reads the entry `CLIENT_IP_TRUSTED_PROXIES` from the right, 1 by default
for one proxy. Set the header only when the API is reachable through the proxy alone: compose.yaml
publishes port 8787 on every interface, so bind it to `127.0.0.1:8787:8787` or close it in the
firewall, or anyone could write the header themselves. compose.yaml runs both apps with
`NODE_ENV=production`, which keeps Better Auth's own sign-in limits on.

To update, `git pull && docker compose up -d --build`. The API migrates the database as it
starts.

## Running the web image alone

```bash
docker run -p 3000:3000 -e VITE_POSTHOG_KEY=phc_… -e VITE_POSTHOG_HOST=https://eu.i.posthog.com \
  ghcr.io/pixelactstudio/hexlode:latest
```

## Secrets and settings in GitHub

Under **Settings → Secrets and variables → Actions**:

| Name                               | Kind                             | Used for                                                                                                                                            |
| ---------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOKPLOY_API_WEBHOOK_URL`          | Secret, `production` environment | Deploying the API after every push to `main`.                                                                                                       |
| `DOKPLOY_WEBHOOK_URL`              | Secret, `production` environment | Deploying the web app after every push to `main`, after the API.                                                                                    |
| `POSTHOG_CLI_API_KEY`              | Secret, optional                 | Uploading the web app's source maps to PostHog error tracking.                                                                                      |
| `POSTHOG_CLI_PROJECT_ID`           | Variable, optional               | The PostHog project the source maps go to.                                                                                                          |
| `POSTHOG_CLI_HOST`                 | Variable, optional               | PostHog's app host for the upload. Defaults to `https://us.posthog.com`.                                                                            |
| `RELEASE_PLEASE_TOKEN`             | Secret                           | A fine-grained token with contents and pull requests write access, so CI runs on the release pull request.                                          |
| `NPM_TOKEN`                        | Secret                           | Publishing `@hexlode/format` and `@hexlode/drop`. An npm automation token.                                                                          |
| `TURBO_TOKEN`                      | Secret, optional                 | Turbo's remote cache. Runs on `main` write it; every other run only reads it.                                                                       |
| `TURBO_REMOTE_CACHE_SIGNATURE_KEY` | Secret, optional                 | Signing the remote cache. Runs on `main` sign what they upload and refuse unsigned artifacts. A long random string, such as `openssl rand -hex 32`. |
| `TURBO_TEAM`                       | Variable, optional               | The Turbo team the token belongs to.                                                                                                                |

### Environments

The `production` environment (**Settings → Environments**) must allow only `main`: under
**Deployment branches and tags**, choose **Selected branches and tags** and add `main`. Keep the
Dokploy webhooks in that environment rather than in the repository's secrets. `release.yml`
runs its jobs on `main` only, and the environment rule keeps the webhooks from any workflow run on
another branch as well.

Every check runs in GitHub Actions ([ADR 0019](./docs/adr/0019-checks-run-only-in-github-actions.md)).
Branch protection on `main` should require the `CI OK` check and the `Conventional title` check,
and the Renovate GitHub App should be installed for dependency updates.
