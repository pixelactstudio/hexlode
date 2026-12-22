#!/usr/bin/env bash
# Starts a freshly built web image and checks that it serves: the home page renders, carries a
# public key set only on the running container (ADR 0008), and the container reports healthy when the
# image has a health check. Given the version the image was built with, the health route must report
# it. The port is read from the image's EXPOSE, so the Dockerfile owns it.
set -euo pipefail
shopt -s inherit_errexit

image="${1:?Usage: smoke-image.sh <image> [version]}"
version="${2:-}"
app_container="smoke-web-$$"
host_port=18080
runtime_key="phc_runtime_check"

cleanup() {
  docker rm --force "$app_container" >/dev/null 2>&1 || true
}

show_logs() {
  echo "::group::Container logs"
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
  local body reported
  [ -n "$version" ] || return 0
  body="$(curl -fsS "http://127.0.0.1:$host_port/api/health")" || fail "/api/health did not return 200."
  reported="$(jq -r '.version // ""' <<<"$body")" || fail "/api/health did not return JSON: $body"
  [ "$reported" = "$version" ] \
    || fail "/api/health reports version '$reported', not '$version', the version the image was built with."
  echo "/api/health reports version $version."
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

main() {
  local port page
  trap cleanup EXIT
  port="$(exposed_port)" || fail "The image exposes no port. Add EXPOSE to apps/web/Dockerfile."
  docker run --detach --name "$app_container" \
    --publish "127.0.0.1:$host_port:$port" \
    --env "VITE_POSTHOG_KEY=$runtime_key" \
    "$image" >/dev/null
  wait_for_url "http://127.0.0.1:$host_port/" 90 || fail "The image did not answer / within 90 seconds."
  page="$(curl -fsS "http://127.0.0.1:$host_port/")" || fail "/ did not return 200."
  grep -qai 'hexlode' <<<"$page" || fail "/ did not render the Hexlode page."
  grep -qaF "$runtime_key" <<<"$page" || fail "/ does not carry the PostHog key set on the container, so the server did not read its environment."
  check_version
  wait_for_health || fail "The container never reported healthy."
  echo "The image serves / and reads its configuration at runtime."
}

main
