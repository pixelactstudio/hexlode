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

# Production dependencies of the API and the workspaces it imports. Bun runs the TypeScript sources
# directly, so nothing is built. The prune keeps the API's development workspaces too (the test
# helpers and the Vitest config); `--filter-prod` leaves them and their dependencies out.
FROM base AS installer
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile --prod --filter-prod "@hexlode/api..."
COPY --from=pruner /app/out/full/ .

# The native addon: the Rust image engine built as a Node-API library for the image's own
# architecture, which server runs load (ADR 0024). The codecs assemble AV1 kernels with NASM and
# compile libwebp and libdeflate with the C compiler (ADR 0021). Without rust-toolchain.toml in the
# context, the image's pinned toolchain builds it. The lockfile is used when the branch has one.
FROM rust:1.100.1-slim-bookworm AS native-addon
# Debian replaces package versions within a release, so the pinned base image pins these instead.
# hadolint ignore=DL3008
RUN apt-get update \
    && apt-get install --yes --no-install-recommends gcc libc6-dev nasm \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY Cargo.toml Cargo.lock* ./
COPY crates ./crates
RUN --mount=type=cache,id=hexlode-cargo-registry,target=/usr/local/cargo/registry \
    --mount=type=cache,id=hexlode-napi-target,target=/build/target \
    if [ -f Cargo.lock ]; then \
      cargo build --release --package hexlode-napi --locked; \
    else \
      cargo build --release --package hexlode-napi; \
    fi \
    && cp target/release/libhexlode_napi.so /build/hexlode.node

FROM oven/bun:1.4.4-slim AS runner
# The release name, which image.yml passes to both images as HEXLODE_VERSION. The API reports it as
# APP_REVISION on /health and on its PostHog exceptions and logs.
ARG HEXLODE_VERSION=dev
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 APP_REVISION=$HEXLODE_VERSION
WORKDIR /app
# Root owns the code; the server runs as the image's unprivileged `bun` user and cannot change it.
COPY --from=installer /app .
COPY --from=native-addon /build/hexlode.node /app/apps/api/native/hexlode.node
ENV HEXLODE_NAPI_PATH=/app/apps/api/native/hexlode.node
USER bun
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Migrations run before the server starts, with drizzle-orm's migrator; they give up on a lock after
# ten seconds (packages/database/src/migration-options.ts).
CMD ["sh", "-c", "cd /app/packages/database && bun scripts/migrate.ts && cd /app/apps/api && exec bun run src/index.ts"]
