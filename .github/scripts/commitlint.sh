#!/usr/bin/env bash
# Lints the messages of the commits in <from>..<to> with commitlint.config.js. There are no git
# hooks (ADR 0019), so this check replaces the commit-msg hook. commitlint is installed into its own
# directory, which keeps it out of the workspace's dependencies.
set -euo pipefail
shopt -s inherit_errexit

usage="Usage: commitlint.sh <from> <to>"
from="${1:?$usage}"
to="${2:?$usage}"
# renovate: datasource=npm depName=@commitlint/cli
commitlint_version="21.2.1"
repository_root="$(git rev-parse --show-toplevel)"
tool_directory="${RUNNER_TEMP:-/tmp}/commitlint"

mkdir -p "$tool_directory"
npm install --prefix "$tool_directory" --no-save --no-audit --no-fund --ignore-scripts \
  "@commitlint/cli@$commitlint_version" "@commitlint/config-conventional@$commitlint_version" >/dev/null
# The config resolves its presets next to itself, so it is copied beside the installed packages. The
# .mjs name makes it an ES module whatever the root package.json says.
cp "$repository_root/commitlint.config.js" "$tool_directory/commitlint.config.mjs"

"$tool_directory/node_modules/.bin/commitlint" \
  --config "$tool_directory/commitlint.config.mjs" \
  --cwd "$repository_root" \
  --from "$from" --to "$to" --verbose
