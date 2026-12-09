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
ARG HEXLODE_VERSION=dev
RUN pnpm exec turbo run build --filter=@hexlode/web
# With a PostHog personal API key (a build secret) and project id, the client's source maps go to
# PostHog error tracking, which then shows readable stack traces. Without them the upload is
# skipped, and a failed upload only costs readable traces, so neither stops the build. Every map is
# deleted either way, so the image never serves one.
ARG POSTHOG_CLI_PROJECT_ID
ARG POSTHOG_CLI_HOST=https://us.posthog.com
ARG POSTHOG_CLI_VERSION=0.20.1
RUN --mount=type=secret,id=POSTHOG_CLI_API_KEY,env=POSTHOG_CLI_API_KEY \
    if [ -n "${POSTHOG_CLI_API_KEY:-}" ] && [ -n "${POSTHOG_CLI_PROJECT_ID:-}" ]; then \
      npx --yes "@posthog/cli@$POSTHOG_CLI_VERSION" sourcemap process \
        --directory apps/web/.output/public \
        --release-name hexlode-web --release-version "$HEXLODE_VERSION" \
        || echo "The source map upload failed, so PostHog shows minified stack traces for this build."; \
    else \
      echo "POSTHOG_CLI_API_KEY or POSTHOG_CLI_PROJECT_ID is not set, so source maps were not uploaded."; \
    fi \
    && find apps/web/.output -name '*.map' -type f -delete \
    && chmod -R a+rX apps/web/.output

FROM gcr.io/distroless/nodejs24-debian13:nonroot
WORKDIR /app
ARG HEXLODE_VERSION=dev
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 HEXLODE_VERSION=$HEXLODE_VERSION
COPY --from=build /app/apps/web/.output ./.output
# Runs as the distroless image's unprivileged user; the files it serves stay owned by root.
USER nonroot
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD [".output/server/index.mjs"]
