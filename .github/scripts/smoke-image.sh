#!/usr/bin/env bash
# Starts a freshly built image and checks that it serves.
#   web: the home page renders, carries a public key set only on the running container (ADR 0008),
#        and the container reports healthy when the image has a health check.
#   api: starts against an empty PostgreSQL 17, migrates it, and answers /health.
# Given the version the image was built with, both apps must report it on their health route.
# The port is read from the image's EXPOSE, so the Dockerfiles own it.
set -euo pipefail
shopt -s inherit_errexit

usage="Usage: smoke-image.sh web|api <image> [version]"
app="${1:?$usage}"
image="${2:?$usage}"
version="${3:-}"
suffix="$$"
network="smoke-$suffix"
app_container="smoke-$app-$suffix"
database_container="smoke-database-$suffix"
postgres_image="postgres:17-alpine"
host_port=18080
runtime_key="phc_runtime_check"

cleanup() {
  docker rm --force "$app_container" "$database_container" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}

show_logs() {
  echo "::group::$app container logs"
  docker logs "$app_container" 2>&1 | tail -n 200 || true
  echo "::endgroup::"
}

fail() {
  echo "::error::$1"
  show_logs
  exit 1
}

exposed_port() {
  local port
  port="$(docker image inspect --format '{{json .Config.ExposedPorts}}' "$image" | jq -r 'keys? // [] | .[0] // ""')"
  [ -n "$port" ] || return 1
  printf '%s\n' "${port%%/*}"
}

wait_for_url() {
  local url="$1" seconds="$2" attempt
  for attempt in $(seq 1 "$seconds"); do
    if curl -fsS -o /dev/null --max-time 5 "$url" 2>/dev/null; then
      return 0
    fi
    if [ "$(docker inspect --format '{{.State.Running}}' "$app_container" 2>/dev/null)" != "true" ]; then
      echo "The container stopped after $attempt seconds."
      return 1
    fi
    sleep 1
  done
  return 1
}

# Fails unless the health route reports the version the image was built with, when one was given.
check_version() {
  local route="$1" field="$2" body reported
  [ -n "$version" ] || return 0
  body="$(curl -fsS "http://127.0.0.1:$host_port$route")" || fail "$route did not return 200."
  reported="$(jq -r --arg field "$field" '.[$field] // ""' <<<"$body")" \
    || fail "$route did not return JSON: $body"
  [ "$reported" = "$version" ] \
    || fail "$route reports $field '$reported', not '$version', the version the image was built with."
  echo "$route reports $field $version."
}

wait_for_health() {
  local status="none" attempt
  if [ "$(docker image inspect --format '{{if .Config.Healthcheck}}yes{{end}}' "$image")" != "yes" ]; then
    echo "The image has no health check."
    return 0
  fi
  for attempt in $(seq 1 45); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$app_container")"
    [ "$status" = healthy ] && return 0
    sleep 2
  done
  echo "The health check reports $status after $attempt attempts."
  return 1
}

start_database() {
  local attempt
  docker run --detach --name "$database_container" --network "$network" \
    --env POSTGRES_USER=hexlode --env POSTGRES_PASSWORD=hexlode --env POSTGRES_DB=hexlode \
    "$postgres_image" >/dev/null
  for attempt in $(seq 1 30); do
    if docker exec "$database_container" pg_isready --username hexlode --dbname hexlode >/dev/null 2>&1; then
      return 0
    fi
    echo "Waiting for PostgreSQL, attempt $attempt."
    sleep 2
  done
  echo "::error::PostgreSQL did not become ready."
  return 1
}

smoke_web() {
  local port="$1" page
  docker run --detach --name "$app_container" --network "$network" \
    --publish "127.0.0.1:$host_port:$port" \
    --env "VITE_POSTHOG_KEY=$runtime_key" \
    "$image" >/dev/null
  wait_for_url "http://127.0.0.1:$host_port/" 90 || fail "The web image did not answer / within 90 seconds."
  page="$(curl -fsS "http://127.0.0.1:$host_port/")" || fail "/ did not return 200."
  grep -qai 'hexlode' <<<"$page" || fail "/ did not render the Hexlode page."
  grep -qaF "$runtime_key" <<<"$page" || fail "/ does not carry the PostHog key set on the container, so the server did not read its environment."
  check_version /api/health version
  wait_for_health || fail "The web container never reported healthy."
  echo "The web image serves / and reads its configuration at runtime."
}

smoke_api() {
  local port="$1" body
  start_database
  docker run --detach --name "$app_container" --network "$network" \
    --publish "127.0.0.1:$host_port:$port" \
    --env NODE_ENV=production \
    --env "DATABASE_URL=postgres://hexlode:hexlode@$database_container:5432/hexlode" \
    --env "BETTER_AUTH_SECRET=$(openssl rand -hex 32)" \
    --env "BETTER_AUTH_URL=http://127.0.0.1:$host_port" \
    --env WEB_ORIGINS=http://127.0.0.1:3000 \
    "$image" >/dev/null
  wait_for_url "http://127.0.0.1:$host_port/health" 180 || fail "The api image did not answer /health within 180 seconds."
  body="$(curl -fsS "http://127.0.0.1:$host_port/health")" || fail "/health did not return 200."
  echo "/health answered: $body"
  check_version /health revision
  wait_for_health || fail "The api container never reported healthy."
  echo "The api image migrated an empty database and answers /health."
}

main() {
  local port
  trap cleanup EXIT
  docker network create "$network" >/dev/null
  port="$(exposed_port)" || fail "The $app image exposes no port. Add EXPOSE to apps/$app/Dockerfile."
  case "$app" in
    web) smoke_web "$port" ;;
    api) smoke_api "$port" ;;
    *)
      echo "$usage" >&2
      exit 2
      ;;
  esac
}

main
