#!/usr/bin/env bash
# Prints the id of a successful run of .github/workflows/<workflow-file>, started by one of <event>,
# that uploaded the artifact <artifact-name>. CI and the nightly name their artifacts after what they
# tested, so a later run can skip work an earlier run already proved.
#
# Only runs of this repository's own branches count: a pull request from a fork runs its own code
# and could upload any artifact name. With TREE set, a run that was not started by a pull request
# must also have tested a commit with that tree. A pull request run tests the merge commit GitHub
# made for it, which the run does not name, so for those the artifact name stands for the tree.
set -euo pipefail
shopt -s inherit_errexit

usage="Usage: ci-find-passed-run.sh <artifact-name> <workflow-file> <event>..."
artifact="${1:?$usage}"
workflow_file="${2:?$usage}"
shift 2
accepted_events=("$@")
repository="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY must name the owner/repository to search}"
workflow_path=".github/workflows/$workflow_file"
expected_tree="${TREE:-}"

runs_with_artifact() {
  gh api "repos/$repository/actions/artifacts?name=$artifact&per_page=50" \
    --jq '.artifacts[] | select(.expired | not) | .workflow_run.id'
}

# The fields are separated by spaces, so each is replaced by "-" when it is missing.
run_summary() {
  gh api "repos/$repository/actions/runs/$1" \
    --jq '[.event, (.conclusion // "pending"), (.head_repository.full_name // "-"), (.path // "-"), (.head_sha // "-")] | join(" ")'
}

tree_of() {
  gh api "repos/$repository/git/commits/$1" --jq '.tree.sha'
}

is_accepted_event() {
  local event="$1" accepted
  for accepted in "${accepted_events[@]}"; do
    [ "$event" = "$accepted" ] && return 0
  done
  return 1
}

run_passed() {
  local event conclusion head_repository path head_sha
  read -r event conclusion head_repository path head_sha <<<"$(run_summary "$1")"
  [ "$conclusion" = "success" ] || return 1
  is_accepted_event "$event" || return 1
  [ "$head_repository" = "$repository" ] || return 1
  [ "$path" = "$workflow_path" ] || return 1
  if [ -n "$expected_tree" ] && [ "$event" != "pull_request" ]; then
    [ "$(tree_of "$head_sha")" = "$expected_tree" ] || return 1
  fi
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
