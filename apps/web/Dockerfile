# syntax=docker/dockerfile:1
# Builds from the repository root: docker build -f apps/web/Dockerfile .

FROM --platform=$BUILDPLATFORM node:24.18.0-slim AS base
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 SKIP_ENV_VALIDATION=1 TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

# Keeps only the web app and the workspaces it depends on, with a lockfile cut down to match.
FROM base AS pruner
COPY . .
RUN pnpm dlx turbo@2.11.10 prune @hexlode/web --docker

FROM base AS build
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
# The site is static, so its settings are fixed here. The published image is built without a
# PostHog key, so it sends nothing. `_headers` and `_redirects` are for Cloudflare Pages; nginx.conf
# says the same for this image.
ARG HEXLODE_VERSION=dev
ARG HEXLODE_ENVIRONMENT
ARG VITE_POSTHOG_KEY
ARG VITE_POSTHOG_HOST
RUN pnpm exec turbo run build --filter=@hexlode/web \
    && rm apps/web/.output/public/_headers apps/web/.output/public/_redirects \
    && chmod -R a+rX apps/web/.output/public

# The official image, run as its `nginx` user, which gets the cache folder and a pid file it can
# write. The files it serves stay owned by root.
FROM nginx:1.30.9-alpine-slim
# Alpine's security fixes come out faster than new nginx images.
RUN apk upgrade --no-cache \
    && sed -i -e '/^user /d' -e 's|^pid .*;|pid /tmp/nginx.pid;|' /etc/nginx/nginx.conf \
    && chown -R nginx:nginx /var/cache/nginx
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/.output/public /usr/share/nginx/html
USER nginx
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/version.json || exit 1
