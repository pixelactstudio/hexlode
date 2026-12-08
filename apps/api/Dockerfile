# syntax=docker/dockerfile:1
# Builds from the repository root: docker build -f apps/api/Dockerfile .

FROM node:24.18.0-slim AS base
ENV SKIP_ENV_VALIDATION=1 TURBO_TELEMETRY_DISABLED=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN corepack enable
WORKDIR /app

# Keeps only the API and the workspaces it depends on, with a lockfile cut down to match.
FROM base AS pruner
COPY . .
RUN pnpm dlx turbo@2.11.10 prune @hexlode/api --docker

# Production dependencies only. Bun runs the TypeScript sources directly, so nothing is built.
FROM base AS installer
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile --prod
COPY --from=pruner /app/out/full/ .

# The native addon: the Rust image engine compiled for Node-API, which the runner will load to run
# pipelines on the server. Nothing is compiled here yet and the runner copies nothing from it, so
# BuildKit skips the stage until the addon's sources and its COPY into the runner are added.
FROM rust:1.90-slim-bookworm AS native-addon
WORKDIR /build

FROM oven/bun:1.4.4-slim AS runner
ARG APP_REVISION=dev
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 APP_REVISION=$APP_REVISION
WORKDIR /app
# Root owns the code; the server runs as the image's unprivileged `bun` user and cannot change it.
COPY --from=installer /app .
USER bun
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Migrations run before the server starts; they give up on a lock after ten seconds (drizzle.config.ts).
CMD ["sh", "-c", "cd /app/packages/database && bunx drizzle-kit migrate && cd /app/apps/api && exec bun run src/index.ts"]
