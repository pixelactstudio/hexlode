#!/usr/bin/env bash
# Prints the id of a successful run of <workflow-name>, started by one of <event>, that uploaded the
# artifact <artifact-name>. CI and the nightly name their artifacts after what they tested, so a
# later run can skip work an earlier run already proved.
set -euo pipefail
shopt -s inherit_errexit

usage="Usage: ci-find-passed-run.sh <artifact-name> <workflow-name> <event>..."
artifact="${1:?$usage}"
workflow="${2:?$usage}"
shift 2
accepted_events=("$@")
repository="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must name the owner/repository to search}"

runs_with_artifact() {
  gh api "repos/$repository/actions/artifacts?name=$artifact&per_page=50" \
    --jq '.artifacts[] | select(.expired | not) | .workflow_run.id'
}

run_summary() {
  gh api "repos/$repository/actions/runs/$1" --jq '[.event, (.conclusion // "pending"), .name] | join(" ")'
}

is_accepted_event() {
  local event="$1" accepted
  for accepted in "${accepted_events[@]}"; do
    [ "$event" = "$accepted" ] && return 0
  done
  return 1
}

run_passed() {
  local event conclusion name
  read -r event conclusion name <<<"$(run_summary "$1")"
  [ "$name" = "$workflow" ] && [ "$conclusion" = "success" ] && is_accepted_event "$event"
}

if ! runs="$(runs_with_artifact)"; then
  echo "::warning::Could not list the artifacts named $artifact, so no earlier run is trusted." >&2
  exit 1
fi

for run in $runs; do
  if run_passed "$run"; then
    echo "$run"
    exit 0
  fi
done
exit 1
