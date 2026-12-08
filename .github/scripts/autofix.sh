#!/usr/bin/env bash
# Refreshes the lockfiles, regenerates generated files and applies the formatters and lint fixes,
# then commits and pushes the result to the branch and dispatches CI on the new commit. Nobody runs
# these tools locally (ADR 0019), so this is where they run.
#
# Writes `stop=true` to GITHUB_OUTPUT when this run's commit is superseded: either a fix commit was
# pushed, or the branch moved on while this ran. The rest of the run then skips.
set -euo pipefail
shopt -s inherit_errexit

branch="${BRANCH:?BRANCH must name the branch to fix}"
base="${BASE:-}"
output="${GITHUB_OUTPUT:-/dev/stdout}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
commit_message="chore: apply formatters and refresh lockfiles"
bot_name="github-actions[bot]"
bot_email="41898282+github-actions[bot]@users.noreply.github.com"
# Turbo writes task logs into each workspace; they are never committed.
pathspec=(. ':!:**/.turbo/**')

if [ "$branch" = "main" ]; then
  echo "::error::Autofix never pushes to main."
  exit 1
fi

# A tool that fails here, such as a lint error with no automatic fix, fails again in the checks job
# with its full output, so autofix keeps going and fixes what it can.
attempt() {
  local description="$1"
  shift
  echo "::group::$description"
  if ! "$@"; then
    echo "::warning::$description failed; the checks job reports why."
  fi
  echo "::endgroup::"
}

cargo_manifests_changed() {
  [ -n "$base" ] || return 0
  git cat-file -e "${base}^{commit}" 2>/dev/null || return 0
  [ -n "$(git diff --name-only "$base" HEAD -- 'Cargo.toml' '**/Cargo.toml')" ]
}

refresh_lockfiles() {
  echo "::group::Refresh pnpm-lock.yaml"
  # pnpm freezes the lockfile by default on CI, so this run unfreezes it explicitly.
  pnpm install --lockfile-only --no-frozen-lockfile
  pnpm install --frozen-lockfile
  echo "::endgroup::"
  [ -f Cargo.toml ] || return 0
  if [ ! -f Cargo.lock ]; then
    echo "::group::Generate Cargo.lock"
    cargo generate-lockfile
    echo "::endgroup::"
  elif cargo_manifests_changed; then
    echo "::group::Refresh the workspace crates in Cargo.lock"
    cargo update --workspace
    echo "::endgroup::"
  fi
}

apply_fixes() {
  attempt "Regenerate generated files" pnpm run generate
  attempt "Format" pnpm run format:fix
  attempt "Apply lint fixes" pnpm run lint:fix
  if [ -f Cargo.toml ]; then
    attempt "Format Rust" cargo fmt --all
  fi
}

keep_workflows_unchanged() {
  # The workflow token cannot push changes to workflow files, so those stay as they are and the
  # checks job reports them.
  if [ -n "$(git status --porcelain -- .github/workflows)" ]; then
    echo "::warning::The formatter changed files in .github/workflows. The workflow token cannot push them; format them in the branch."
    git checkout -- .github/workflows
  fi
}

last_commit_is_autofix() {
  [ "$(git log -1 --format='%an')" = "$bot_name" ] && [ "$(git log -1 --format='%s')" = "$commit_message" ]
}

commit_and_push() {
  git config user.name "$bot_name"
  git config user.email "$bot_email"
  git add --all -- "${pathspec[@]}"
  git commit --quiet --no-verify --message "$commit_message"
  if ! git push origin "HEAD:refs/heads/$branch"; then
    echo "::notice::$branch moved while autofix ran, so the newer commit's run takes over."
    echo "stop=true" >>"$output"
    exit 0
  fi
}

main() {
  local changed_files
  refresh_lockfiles
  apply_fixes
  keep_workflows_unchanged

  changed_files="$(git status --porcelain -- "${pathspec[@]}")"
  if [ -z "$changed_files" ]; then
    echo "Nothing to fix." >>"$summary"
    echo "stop=false" >>"$output"
    return
  fi

  # The formatters should settle in one pass. If the last commit is already autofix's and the tree
  # still changes, pushing again would start a loop.
  if last_commit_is_autofix; then
    echo "::error::The formatters changed files again right after their own commit. They do not settle, so autofix stops here:"
    printf '%s\n' "$changed_files"
    exit 1
  fi

  commit_and_push
  gh workflow run ci.yml --ref "$branch"
  {
    echo "### Autofix"
    echo
    echo "Pushed \`$commit_message\` as $(git rev-parse --short HEAD) and started CI on it. This run stops here."
    echo
    echo '```'
    printf '%s\n' "$changed_files"
    echo '```'
  } >>"$summary"
  echo "stop=true" >>"$output"
}

main
