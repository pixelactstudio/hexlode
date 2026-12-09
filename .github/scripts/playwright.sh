#!/usr/bin/env bash
# Finds the Playwright versions the lockfile installed and installs their Chromium builds.
# Vitest browser mode and the end-to-end tests can sit in different workspaces, so the versions
# are read from pnpm's virtual store instead of one workspace's bin directory.
#   playwright.sh versions   prints the installed versions, one line, for a cache key
#   playwright.sh install    installs Chromium and its system libraries for each version
set -euo pipefail
shopt -s inherit_errexit nullglob

usage="Usage: playwright.sh versions|install"
command="${1:?$usage}"
store="node_modules/.pnpm"

installed_packages() {
  local directory
  for directory in "$store"/playwright@*/node_modules/playwright; do
    printf '%s\n' "$directory"
  done
}

version_of() {
  local name
  name="$(basename "$(dirname "$(dirname "$1")")")"
  name="${name#playwright@}"
  printf '%s\n' "${name%%_*}"
}

main() {
  local packages=() package versions=()
  mapfile -t packages < <(installed_packages)
  if [ "${#packages[@]}" -eq 0 ]; then
    echo "::error::Playwright is not installed. Add it to the workspace whose tests use it."
    exit 1
  fi
  case "$command" in
    versions)
      for package in "${packages[@]}"; do
        versions+=("$(version_of "$package")")
      done
      printf '%s\n' "${versions[*]}"
      ;;
    install)
      for package in "${packages[@]}"; do
        echo "Installing Chromium for Playwright $(version_of "$package")."
        node "$package/cli.js" install --with-deps chromium
      done
      ;;
    *)
      echo "$usage" >&2
      exit 2
      ;;
  esac
}

main
