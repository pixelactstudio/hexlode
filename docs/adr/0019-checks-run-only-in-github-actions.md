# Checks run only in GitHub Actions

Every check runs in GitHub Actions and nowhere else. Nobody installs, builds, tests, type checks,
lints or formats on their own machine, and there are no git hooks: no Husky and no `.vite-hooks`.
Developers and agents edit files, commit and push; `ci.yml` does the rest. The machine the project
is written on cannot take the load of a Rust workspace, a pnpm monorepo, Playwright and Docker at
once.

What a hook used to do now happens in CI:

- **Autofix.** On a branch of this repository (never `main`, never a fork), the first job refreshes
  `pnpm-lock.yaml`, creates or refreshes `Cargo.lock`, regenerates the generated files, applies the
  formatters and lint fixes and runs `cargo fmt`. Those tools and the packages they load are the
  branch's code, so this job holds a read-only token, keeps no credentials in its checkout, and
  uploads any change as a binary patch. A second job, `autofix-push`, runs nothing from the branch:
  it checks out the same commit, applies the patch with `git apply`, commits
  `chore: apply formatters and refresh lockfiles` as `github-actions[bot]`, pushes, starts `ci.yml`
  on the branch with `workflow_dispatch` (a push with the workflow token starts no workflow), and
  every later job of the stale run skips. The run on the new commit changes nothing and proceeds.
  If the last commit is already autofix's and the tools change the tree again, the job fails
  instead of pushing, so a formatter that does not settle cannot loop.
- **Commit messages** are linted in the checks job with `commitlint.config.js`, and pull request
  titles by `pr-title.yml`, because squash merges use the title.

CI follows pixelactstudio's two tiers (its ADR 0022): pull requests into `main` and pushes to it run
every job; other branches run the jobs whose area changed, from `scripts/ci-plan.sh`; a push whose
tree already passed a pull request run skips straight to green. The nightly tests `main`'s head
with everything, plus newly published advisories, full-history scans, the static CLI build and the
GitHub Action on every runner it supports. The `CI OK` job is the one check branch protection
requires.

## Runners

GitHub-hosted runners: `ubuntu-24.04`, `ubuntu-24.04-arm` for native arm64 images and binaries,
`macos-15` and `macos-15-intel` for the macOS binaries, `windows-2025` for Windows. The repository
is public, so they cost nothing. GitHub retires these images, and a retired one fails only the
release job that names it, so the nightly runs on each of them. A run of `release.yml` dispatched
with a CLI version then publishes the binaries that release lacks. pixelactstudio uses Blacksmith
runners because it is private and pays per minute; that reason does not apply here. `macos-13`, the
last free Intel macOS image before `macos-15-intel`, was retired in December 2025, and `macos-14` in
November 2026.

## Considered options

- **Git hooks with lint-staged**, as before. They run the formatter and linters on the developer's
  machine at every commit, which is the load this decision removes, and they are skipped with
  `--no-verify` anyway.
- **Failing CI on unformatted code without fixing it.** Every formatting slip would cost a round
  trip through a machine that cannot run the formatter.
- **A GitHub App token for autofix**, so its push starts CI by itself. It needs a private key in the
  repository's secrets; dispatching the workflow with the built-in token does the same with nothing
  to rotate.

## Consequences

- Feedback is slower: a mistake shows up minutes after the push instead of at the commit. Easy CI
  and the area selection keep that short.
- Autofix cannot change files in `.github/workflows`, because the workflow token may not push them.
  It leaves them alone and the checks job reports them.
- A fork's pull request gets no autofix. Its checks fail on formatting or a stale lockfile, and the
  contributor runs the tools themselves or a maintainer pushes the fix.
- The autofix commit is authored by `github-actions[bot]`. A pull request shows it between the
  author's commits, and the squash merge folds it in.
- Release Please opens its pull request with `RELEASE_PLEASE_TOKEN` when that secret exists, so CI
  and autofix run on it like any other branch. With the built-in token alone, CI does not start on
  the release pull request.
- Scheduled workflows run only from `main`, so a change to `nightly.yml` takes effect once it is
  merged.
