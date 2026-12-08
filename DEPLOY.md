# Deploying Hexlode

Hexlode is two Docker images. The web app (`apps/web`) is everything a visitor uses and works on its
own: without an API, images are processed on the visitor's device and the Hub, sign-in and Say it
stay hidden. The API (`apps/api`) adds accounts, the Hub, API keys and Say it, and
needs PostgreSQL. CI publishes both images to GitHub's container registry. They never need
rebuilding to change a setting ([ADR 0008](./docs/adr/0008-one-image-configured-at-runtime.md)).

The hosted site runs on Dokploy, described below from [First deployment](#first-deployment). To
run your own copy on any Docker host, see [Self-hosting with Docker Compose](#self-hosting-with-docker-compose).

## The images

Both are built for `linux/amd64` and `linux/arm64`, each on a native runner, and scanned with Trivy
before they are pushed. The `Release` workflow publishes them on every push to `main`.

| Image                                | App | Port                      | Health route      |
| ------------------------------------ | --- | ------------------------- | ----------------- |
| `ghcr.io/pixelactstudio/hexlode`     | web | `3000`                    | `GET /api/health` |
| `ghcr.io/pixelactstudio/hexlode-api` | API | see `apps/api/Dockerfile` | `GET /health`     |

| Tag            | Updated                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `latest`       | When that app is released. Production runs this tag.                                                                   |
| `1.2.3`, `1.2` | When that app is released: merging the Release Please pull request tags the web app `v1.2.3` and the API `api-v1.2.3`. |
| `main`         | On every merge to `main`, released or not. Staging runs this tag.                                                      |
| `sha-abc1234`  | On every build. Use it to pin or roll back to one commit.                                                              |

The web container listens on port `3000`, runs as an unprivileged user, and answers
`GET /api/health` with `{"status":"ok","version":"…"}`. Its built-in health check calls that route.
The API container applies its database migrations when it starts, then answers `GET /health`.

## First deployment

### 1. Let Dokploy pull the image

After the first run of the `Release` workflow, open the `hexlode` and `hexlode-api` packages on
GitHub (organisation → Packages → the package → Package settings) and set their visibility to
**Public**. The repository is public, so nothing private is exposed.

To keep the package private instead, create a GitHub token with the `read:packages` scope and add
it in Dokploy under **Settings → Registry** (registry `ghcr.io`, your GitHub username, the token
as password). Then choose that registry in the application's **Advanced** tab.

### 2. Create the application

In your Dokploy project: **Create Service → Application**. On the **General** tab choose the
**Docker** provider, enter `ghcr.io/pixelactstudio/hexlode:latest` as the image and save.

### 3. Set the environment

On the **Environment** tab, add what you use. Every variable is optional: without any, the app
runs with analytics and error reports off.

| Variable              | What it does                                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_POSTHOG_KEY`    | PostHog project key. Turns on cookieless analytics.                                                                                      |
| `VITE_POSTHOG_HOST`   | PostHog API host, for example `https://eu.i.posthog.com`. Defaults to the US host.                                                       |
| `VITE_SENTRY_DSN`     | Sentry DSN. Turns on error reports, logs and tracing in the browser and on the server.                                                   |
| `VITE_API_URL`        | The API's public address, such as `https://api.example.com`. Turns on the Hub, sign-in and Say it. Leave it unset to run without an API. |
| `HEXLODE_ENVIRONMENT` | `staging` on the staging application. Leave it unset in production, which reports as `production`.                                       |
| `PORT`                | The port the server listens on. Defaults to `3000`; change the domain's port to match.                                                   |

The `VITE_*` values are public: they reach every visitor's browser. Never put a secret in a
variable that starts with `VITE_`. A change takes effect on the next deploy or restart. The image
sets `HEXLODE_VERSION` itself; Sentry and PostHog label reports and events with it.

The Sentry organisation, project and auth token are not runtime settings. They are only needed
where the image is built, to upload source maps; see [Readable Sentry stack traces](#readable-sentry-stack-traces).

Hexlode sends PostHog cookieless events, so in the PostHog project turn on **cookieless server
hash mode** (**Project settings → Web analytics**) and **Discard client IP data**. Without the
first, PostHog answers `200 OK` and then drops the events. PostHog also answers `200 OK` for a
wrong project key, or for a key sent to the other region's host, so check that `VITE_POSTHOG_KEY`
is the project's key and `VITE_POSTHOG_HOST` matches its region (`us` or `eu`).

PostHog records `$pageview`, `$pageleave`, clicks, heatmaps and web vitals by itself, so the Web
analytics dashboard fills in. The app's own events, such as `run_started` and `node_added`, are
under **Activity → Events**. PostHog's onboarding snippet `posthog.capture(…)` does not work in
the console, because the app does not put PostHog on `window`; open a page with
`?__posthog_debug=true` to see what PostHog sends.

### 4. Add the domain

On the **Domains** tab, add your host with path `/`, container port `3000`, and HTTPS on with a
Let's Encrypt certificate. HTTPS is required: browsers only allow the file storage Hexlode
processes images in (the Origin Private File System) on secure pages.

### 5. Deploy without downtime

On the **Advanced** tab, under **Swarm Settings**, set **Update Config** so the new container
starts, and passes its health check, before the old one stops:

```json
{
  "Parallelism": 1,
  "Delay": 10000000000,
  "FailureAction": "rollback",
  "Order": "start-first"
}
```

The image already has a health check. Only if you want to change its timing, set **Health
Check** (times are in nanoseconds). The image is distroless, with no shell or `curl`, so the check
runs Node directly:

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

Then click **Deploy**. Open `https://your-domain/api/health` to see the running version.

## Staging and production

The web app runs as two Dokploy applications from the same image, with the same PostHog key and
Sentry DSN:

|                          | Staging                               | Production                                           |
| ------------------------ | ------------------------------------- | ---------------------------------------------------- |
| Image                    | `ghcr.io/pixelactstudio/hexlode:main` | `ghcr.io/pixelactstudio/hexlode:latest`              |
| Deploys when             | a pull request is merged into `main`  | the Release Please pull request releases the web app |
| `HEXLODE_ENVIRONMENT`    | `staging`                             | unset                                                |
| Webhook secret in GitHub | `DOKPLOY_STAGING_WEBHOOK_URL`         | `DOKPLOY_WEBHOOK_URL`                                |

So a merged change shows up on staging to test, and reaches production with the next release. Set
up the staging application like production (steps 1 to 5 above) with the `main` image, its own
domain with HTTPS, and `HEXLODE_ENVIRONMENT=staging`.

Copy each application's webhook from its **Deployments** tab in Dokploy and save it in GitHub
(**Settings → Environments**) as a secret of the `staging` or `production` environment, under the
name in the table. Both environments allow only `main` (see
[Environments](#environments)). Until a
secret is set, the workflow publishes the image and skips that deploy.

### Keeping staging out of the numbers

Both applications report to the same Sentry and PostHog projects, labelled with their environment.

- **Sentry** files every error, log and trace under the environment, `production` or `staging`.
  Pick it with the environment selector at the top of Issues, Traces and Logs. Make alert rules
  fire for the `production` environment only.
- **PostHog** labels every event with an `environment` property. In **Project settings → Product
  analytics → Filter out internal and test users**, add the filter `environment` **is not**
  `staging`, add another for `development`, and turn on **Enable this filter on all new insights**.
  Dashboards then count production only. To check events from staging, turn off **Filter out
  internal and test users** on an insight.

## Readable Sentry stack traces

The build uploads source maps to Sentry, then removes them from the image, when it has these
values. Add them in GitHub under **Settings → Secrets and variables → Actions**:

| Name                | Kind     | Value                                                                                       |
| ------------------- | -------- | ------------------------------------------------------------------------------------------- |
| `SENTRY_AUTH_TOKEN` | Secret   | An organisation token from Sentry: **Settings → Developer Settings → Organization Tokens**. |
| `SENTRY_ORG`        | Variable | The organisation slug, from the Sentry address: `https://<org>.sentry.io`.                  |
| `SENTRY_PROJECT`    | Variable | The project slug, from **Settings → Projects**.                                             |

Without them the image builds the same and Sentry shows minified stack traces.

## Monitoring with Sentry

With `VITE_SENTRY_DSN` set, Sentry receives:

- **Errors** from the browser, server requests and server functions, with file names removed.
- **Logs**: everything the server writes to the console, the same lines Dokploy shows, and the
  warnings and errors the browser writes, with file names removed.
- **Traces** of a fifth of page loads, navigations and server requests, under **Explore → Traces**
  and **Insights**.

Browser reports go to a same-origin route the build generates, which forwards them to Sentry, so
content blockers do not drop them. Session replay stays off.

What it leaves out:

- **PostHog's own console messages**, such as its toolbar failing to load for a signed-in admin.
- **Visitor IP addresses.** Server spans have the address the proxy forwards removed, and header
  values that name an address are filtered. Also turn on **Settings → Projects → hexlode →
  Security & Privacy → Prevent Storing of IP Addresses**, so Sentry keeps none either.
- **Aborts from visitors leaving.** A browser that closes a tab while it sends a report makes the
  server's read fail with `AbortError`; the server drops those instead of reporting a 500.

With the Sentry token and variables set, every deploy is recorded on its release: `sha-<commit>`
for staging and the version for production. **Releases** then shows when each one went out and
where. Profiling is left off because Sentry's free plan does not include it.

Set these up in Sentry itself:

- **Uptime monitor** (**Insights → Uptime**): check `https://your-domain/api/health` so Sentry
  alerts you when the site is down.
- **Alerts** (**Alerts → Create alert**): for example, email on every new issue, or when errors in
  an hour pass a number. Set their environment to `production`, so testing on staging stays quiet.

## Rolling back

Change the image on the **General** tab to an earlier `sha-…` tag and deploy. Every published tag
is listed on the package's GitHub page. Switch back to `latest` to follow releases again.

## Building on the server instead

Dokploy can also build an image from the repository (the **GitHub** or **Git** provider with the
**Dockerfile** build type). Set the Dockerfile path to `apps/web/Dockerfile` or
`apps/api/Dockerfile` and the build context to the repository root, because both images build from
the whole workspace. It works the same, but builds on the VPS, which takes CPU and memory from the
other apps there.

## The API on Dokploy

1. **PostgreSQL.** In the same Dokploy project: **Create Service → Database → PostgreSQL**, version 17. Copy its **Internal Connection URL**, so traffic stays on the VPS.
2. **The application.** **Create Service → Application**, **Docker** provider, image
   `ghcr.io/pixelactstudio/hexlode-api:latest` (or `:main` for staging). Pull access works as in
   step 1 above.
3. **The environment.** `apps/api/.env.example` lists every variable with what it does. At least
   `DATABASE_URL` (the internal connection URL), `BETTER_AUTH_URL` (the API's public address) and
   `BETTER_AUTH_SECRET` (at least 32 random characters). Sign-in with GitHub and Google and Say it
   (`ANTHROPIC_API_KEY`) are each off until their variables are set. Server runs (`POST /v1/runs`)
   are off unless `HEXLODE_RUNS_ENABLED=true`; the image carries the native engine and sets
   `HEXLODE_NAPI_PATH` itself ([ADR 0024](./docs/adr/0024-server-runs-are-opt-in.md)).
   Set `CLIENT_IP_HEADER=x-forwarded-for`: Dokploy's Traefik drops the `X-Forwarded-For`
   a visitor sends and appends the address it received the request from, so the
   rightmost entry is the visitor's. `CLIENT_IP_TRUSTED_PROXIES` stays at its default of 1, for
   Traefik alone; add one for each further proxy that appends to the header, such as a CDN in front
   of Traefik. Without the header setting, every visitor shares Traefik's address and one rate limit.
   Keep `NODE_ENV=production`, which the image sets, so Better Auth's own sign-in limits stay on.
4. **The domain.** Its own host, such as `api.example.com`, with HTTPS, on the container port the
   image exposes. Then set `VITE_API_URL` on the web application to that address and redeploy it.
5. **Zero-downtime deploys.** The same **Update Config** as the web app, with `/health` as the
   health route.

The API applies pending migrations when it starts, so a deploy that adds a migration needs nothing
else. The `Release` workflow publishes the API image but calls no deploy webhook for it: redeploy
the API application in Dokploy after an API release.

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
docker run -p 3000:3000 -e VITE_POSTHOG_KEY=phc_… -e VITE_SENTRY_DSN=https://… \
  ghcr.io/pixelactstudio/hexlode:latest
```

## Secrets and settings in GitHub

Under **Settings → Secrets and variables → Actions**:

| Name                               | Kind                             | Used for                                                                                                                                            |
| ---------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOKPLOY_STAGING_WEBHOOK_URL`      | Secret, `staging` environment    | Deploying staging after every merge.                                                                                                                |
| `DOKPLOY_WEBHOOK_URL`              | Secret, `production` environment | Deploying production after a web release.                                                                                                           |
| `SENTRY_AUTH_TOKEN`                | Secret                           | Uploading source maps and recording deploys.                                                                                                        |
| `SENTRY_ORG`, `SENTRY_PROJECT`     | Variables                        | The same.                                                                                                                                           |
| `RELEASE_PLEASE_TOKEN`             | Secret                           | A fine-grained token with contents and pull requests write access, so CI runs on the release pull request.                                          |
| `NPM_TOKEN`                        | Secret                           | Publishing `@hexlode/format` and `@hexlode/drop`. An npm automation token.                                                                          |
| `TURBO_TOKEN`                      | Secret, optional                 | Turbo's remote cache. Runs on `main` write it; every other run only reads it.                                                                       |
| `TURBO_REMOTE_CACHE_SIGNATURE_KEY` | Secret, optional                 | Signing the remote cache. Runs on `main` sign what they upload and refuse unsigned artifacts. A long random string, such as `openssl rand -hex 32`. |
| `TURBO_TEAM`                       | Variable, optional               | The Turbo team the token belongs to.                                                                                                                |

### Environments

The `staging` and `production` environments (**Settings → Environments**) must allow only `main`:
under **Deployment branches and tags**, choose **Selected branches and tags** and add `main`. Keep
the Dokploy webhooks in those environments rather than in the repository's secrets. `release.yml`
runs its jobs on `main` only, and the environment rule keeps the webhooks from any workflow run on
another branch as well.

Every check runs in GitHub Actions ([ADR 0019](./docs/adr/0019-checks-run-only-in-github-actions.md)).
Branch protection on `main` should require the `CI OK` check and the `Conventional title` check,
and the Renovate GitHub App should be installed for dependency updates.
