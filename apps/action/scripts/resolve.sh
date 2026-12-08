#!/usr/bin/env bash
# Chooses the hexlode CLI release for this runner and writes it to the step outputs: version,
# target, archive name, the folder the archive is cached in and its cache key. Archive names follow
# .github/scripts/package-cli.sh.
#
# Environment: HEXLODE_VERSION (a version or `latest`), HEXLODE_REPOSITORY, HEXLODE_TOKEN,
# and the runner's RUNNER_OS, RUNNER_ARCH, RUNNER_TOOL_CACHE and GITHUB_OUTPUT.
set -euo pipefail

fail() {
  echo "::error::$1"
  exit 1
}

latest_version() {
  local url="https://api.github.com/repos/$HEXLODE_REPOSITORY/releases?per_page=100"
  local headers=(-H "Accept: application/vnd.github+json")
  if [ -n "${HEXLODE_TOKEN:-}" ]; then
    headers+=(-H "Authorization: Bearer $HEXLODE_TOKEN")
  fi
  curl -fsSL --retry 3 --retry-all-errors "${headers[@]}" "$url" |
    jq -r '[.[] | select(.draft == false and .prerelease == false and (.tag_name | startswith("hexlode-cli-v")))][0].tag_name // empty'
}

target_for_runner() {
  case "${RUNNER_OS:-}/${RUNNER_ARCH:-}" in
    Linux/X64) echo x86_64-unknown-linux-musl ;;
    Linux/ARM64) echo aarch64-unknown-linux-musl ;;
    macOS/X64) echo x86_64-apple-darwin ;;
    macOS/ARM64) echo aarch64-apple-darwin ;;
    Windows/X64) echo x86_64-pc-windows-msvc ;;
    *) return 1 ;;
  esac
}

main() {
  local version target archive cache_directory
  if ! [[ "$HEXLODE_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
    fail "The repository input must look like owner/name."
  fi

  version="${HEXLODE_VERSION#v}"
  if [ "$version" = latest ]; then
    version="$(latest_version)"
    version="${version#hexlode-cli-v}"
    [ -n "$version" ] || fail "$HEXLODE_REPOSITORY has no hexlode CLI release yet."
  fi
  if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    fail "The version input must be a version such as 0.2.0, or latest."
  fi

  target="$(target_for_runner)" || fail "hexlode has no build for $RUNNER_OS on $RUNNER_ARCH."
  case "$target" in
    *-windows-*) archive="hexlode-$version-$target.zip" ;;
    *) archive="hexlode-$version-$target.tar.gz" ;;
  esac
  cache_directory="${RUNNER_TOOL_CACHE:-${RUNNER_TEMP:?}}/hexlode/$version/$target"

  {
    echo "version=$version"
    echo "target=$target"
    echo "archive=$archive"
    echo "cache-directory=$cache_directory"
    # Only the archive is cached, and install.sh checks it against the release on every run.
    echo "cache-key=hexlode-cli-archive-$version-$target"
  } >>"$GITHUB_OUTPUT"
  echo "hexlode $version for $target"
}

main
