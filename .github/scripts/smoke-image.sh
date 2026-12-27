#!/usr/bin/env bash
# Starts a freshly built web image and checks that it serves the static site as Cloudflare Pages
# does: the home page, an address without .html, the app shell for a saved pipeline's tool, the
# redirects, a 404, the security headers and, given the version the image was built with,
# version.json. The container must also report healthy. The port is read from the image's EXPOSE,
# so the Dockerfile owns it.
set -euo pipefail
shopt -s inherit_errexit

image="${1:?Usage: smoke-image.sh <image> [version]}"
version="${2:-}"
app_container="smoke-web-$$"
host_port=18080
base="http://127.0.0.1:$host_port"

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

# Fails unless the path answers with the status and, for a redirect, the location.
check_answer() {
  local path="$1" expected="$2" answer
  answer="$(curl -sS -o /dev/null -w '%{http_code} %header{location}' "$base$path")" \
    || fail "$path did not answer."
  [ "${answer% }" = "$expected" ] || fail "$path answered '${answer% }', not '$expected'."
  echo "$path answers $expected."
}

check_version() {
  local body reported
  [ -n "$version" ] || return 0
  body="$(curl -fsS "$base/version.json")" || fail "/version.json did not return 200."
  reported="$(jq -r '.version // ""' <<<"$body")" || fail "/version.json did not return JSON: $body"
  [ "$reported" = "$version" ] \
    || fail "/version.json reports version '$reported', not '$version', the version the image was built with."
  echo "/version.json reports version $version."
}

wait_for_health() {
  local status="none" attempt
  for attempt in $(seq 1 45); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$app_container")"
    [ "$status" = healthy ] && return 0
    sleep 2
  done
  echo "The health check reports $status after $attempt attempts."
  return 1
}

main() {
  local port page headers
  trap cleanup EXIT
  port="$(exposed_port)" || fail "The image exposes no port. Add EXPOSE to apps/web/Dockerfile."
  docker run --detach --name "$app_container" --publish "127.0.0.1:$host_port:$port" "$image" >/dev/null
  wait_for_url "$base/" 90 || fail "The image did not answer / within 90 seconds."
  page="$(curl -fsS "$base/")" || fail "/ did not return 200."
  grep -qai 'hexlode' <<<"$page" || fail "/ did not serve the Hexlode page."
  headers="$(curl -fsSI "$base/")" || fail "/ did not answer a HEAD request."
  grep -qi '^x-content-type-options: nosniff' <<<"$headers" || fail "/ has no security headers."
  check_answer /convert 200
  check_answer /tools/heic-to-jpg 200
  check_answer /tools/00000000-0000-4000-8000-000000000000 200
  check_answer /tools/instagram-no-crop "301 /studio"
  check_answer /guides/ai-agent "301 /docs/cli/mcp"
  check_answer /docs/sdk 200
  check_answer /schema/pipeline.schema.json 200
  check_answer /autopilot "301 /docs/cli/watch"
  check_answer /no-such-page 404
  check_version
  wait_for_health || fail "The container never reported healthy."
  echo "The image serves the site."
}

main
