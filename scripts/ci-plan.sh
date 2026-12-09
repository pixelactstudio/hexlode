#!/usr/bin/env bash
# Plans a CI run: the tier, the commit to compare with, and which areas of the monorepo the change
# reaches. Pull requests into main, pushes to main and runs dispatched on main take the full tier
# and run every job. Other runs skip the jobs whose area did not change. A push whose tree already
# passed a pull request run of the same tier skips everything (ADR 0019).
set -euo pipefail
shopt -s inherit_errexit

event_name="${EVENT_NAME:-push}"
branch="${BRANCH:-$(git rev-parse --abbrev-ref HEAD)}"
target_branch="${TARGET_BRANCH:-}"
head_sha="${HEAD_SHA:-$(git rev-parse HEAD)}"
output="${GITHUB_OUTPUT:-/dev/stdout}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

areas=(node rust conformance e2e image-web image-api)

ci_paths='^(\.github/workflows/ci\.yml|\.github/actions/|\.github/scripts/|scripts/ci-)'
shared_node_paths='^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|vite\.config\.ts|\.node-version|tsconfig[^/]*\.json|tooling/)'
shared_rust_paths='^(Cargo\.toml|Cargo\.lock|rust-toolchain\.toml|\.cargo/)'
node_paths='^(apps/(web|api)/|packages/|crates/hexlode-napi/)'
rust_paths='^(crates/|deny\.toml|rustfmt\.toml|clippy\.toml)'
conformance_paths='^(packages/(conformance|format|core|host-browser)/|crates/hexlode-(format|codecs|engine|wasm-host)/)'
web_paths='^(apps/web/|packages/(format|core|host-browser|api-contract|drop)/)'
api_paths='^(apps/api/|packages/(api-contract|database|auth|format)/|crates/)'

# A dispatched run on a branch, such as the one autofix starts, takes the tier of the branch's open
# pull request.
resolve_target_branch() {
  local pull_request_base=""
  if [ -n "$target_branch" ]; then
    echo "$target_branch"
  elif [ "$event_name" = "workflow_dispatch" ] && [ "$branch" != "main" ]; then
    pull_request_base="$(gh pr list --head "$branch" --state open --json baseRefName --jq '.[0].baseRefName // ""' 2>/dev/null || true)"
    echo "${pull_request_base:-main}"
  else
    echo "$branch"
  fi
}

tier_for() {
  if [ "$1" = "main" ]; then echo full; else echo easy; fi
}

merge_base() {
  local base="${BASE_SHA:-}" target="$1"
  if [ -z "$base" ] && [ "$event_name" = "workflow_dispatch" ] && [ "$branch" != "$target" ]; then
    base="$(git rev-parse --verify --quiet "refs/remotes/origin/$target" || true)"
  fi
  [ -n "$base" ] || return 0
  git cat-file -e "${base}^{commit}" 2>/dev/null || return 0
  git merge-base "$base" "$head_sha" || true
}

tested_tree_artifact() {
  echo "ci-tested-tree-$1-$2"
}

passed_pull_request_run() {
  TREE="$2" "$script_directory/ci-find-passed-run.sh" "$(tested_tree_artifact "$1" "$2")" ci.yml pull_request workflow_dispatch
}

reason_to_run_everything() {
  local tier="$1" base="$2" files="$3"
  if [ "$tier" = full ]; then
    echo "the full tier runs every job"
  elif [ -z "$base" ]; then
    echo "there is no base commit to compare with"
  elif [ "$files" = "!" ]; then
    echo "git could not list the changed files"
  elif grep -Eq "$ci_paths" <<<"$files"; then
    echo "the CI configuration changed"
  fi
}

changed() {
  local files="$1"
  shift
  local pattern
  for pattern in "$@"; do
    grep -Eq "$pattern" <<<"$files" && return 0
  done
  return 1
}

area_changed() {
  local area="$1" files="$2"
  case "$area" in
    node) changed "$files" "$node_paths" "$shared_node_paths" ;;
    rust) changed "$files" "$rust_paths" "$shared_rust_paths" ;;
    conformance) changed "$files" "$conformance_paths" "$shared_node_paths" "$shared_rust_paths" ;;
    e2e) changed "$files" "$web_paths" "$shared_node_paths" ;;
    image-web) changed "$files" "$web_paths" "$shared_node_paths" '^\.dockerignore$' ;;
    image-api) changed "$files" "$api_paths" "$shared_node_paths" "$shared_rust_paths" '^\.dockerignore$' ;;
  esac
}

write_gate_skip() {
  local tier="$1" tree="$2" run="$3" area
  {
    echo "gate-passed=true"
    echo "tier=$tier"
    echo "tree=$tree"
    echo "tested-tree-artifact=$(tested_tree_artifact "$tier" "$tree")"
    for area in "${areas[@]}"; do echo "$area=false"; done
  } >>"$output"
  {
    echo "### Plan"
    echo
    echo "Run [$run](https://github.com/${GITHUB_REPOSITORY:-}/actions/runs/$run) passed the $tier tier on the same tree, ${tree:0:8}, so this run checks nothing again."
  } >>"$summary"
}

main() {
  local target tier base tree files="" reason passed_run area value
  local -A selected=()
  target="$(resolve_target_branch)"
  tier="$(tier_for "$target")"
  base="$(merge_base "$target")"
  tree="$(git rev-parse "${head_sha}^{tree}")"

  if [ "$event_name" = "push" ] && passed_run="$(passed_pull_request_run "$tier" "$tree")"; then
    write_gate_skip "$tier" "$tree" "$passed_run"
    return
  fi

  if [ -n "$base" ]; then
    files="$(git diff --name-only --no-renames "$base" "$head_sha")" || files="!"
  fi
  reason="$(reason_to_run_everything "$tier" "$base" "$files")"
  for area in "${areas[@]}"; do
    if [ -n "$reason" ] || area_changed "$area" "$files"; then
      selected[$area]=true
    else
      selected[$area]=false
    fi
  done

  {
    echo "gate-passed=false"
    echo "tier=$tier"
    echo "target=$target"
    echo "base=$base"
    echo "tree=$tree"
    echo "tested-tree-artifact=$(tested_tree_artifact "$tier" "$tree")"
    if [ -n "$reason" ]; then echo "run-everything=true"; else echo "run-everything=false"; fi
    for area in "${areas[@]}"; do echo "$area=${selected[$area]}"; done
  } >>"$output"
  {
    echo "### Plan"
    echo
    echo "- **Tier:** $tier, for a change into $target, compared with ${base:0:8}."
    if [ -n "$reason" ]; then
      echo "- **Scope:** every job, because $reason."
    else
      echo "- **Scope:** the jobs whose area changed."
    fi
    for area in "${areas[@]}"; do
      if [ "${selected[$area]}" = true ]; then value=runs; else value=skipped; fi
      echo "- **$area:** $value."
    done
  } >>"$summary"
}

main
