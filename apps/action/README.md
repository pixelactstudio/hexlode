# Hexlode GitHub Action

Runs a Hexlode pipeline over images in a workflow, with the native `hexlode` command. Design the
pipeline in the Studio, save it as a `.hexlode` file or copy its link, and the action runs the same
pipeline on every push.

The action downloads the `hexlode` release archive for the runner's system from this repository's
releases, checks it against the SHA-256 published next to it and its build provenance attestation,
caches it, and runs `hexlode run --json`. It runs on Linux (x64 and arm64), macOS (Intel and Apple silicon) and Windows
(x64) runners, and needs `curl`, `jq` and `bash`, which GitHub-hosted runners have.

## Example

```yaml
name: Images

on:
  push:
    paths: ["images/**", "web.hexlode"]

permissions:
  contents: read

jobs:
  optimise:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1

      - name: Make the web images
        id: hexlode
        # Pin the full commit SHA of an action-v1 release; the comment names the version.
        uses: pixelactstudio/hexlode/apps/action@<commit-sha> # action-v1.x.y
        with:
          pipeline: web.hexlode
          inputs: |
            images/**/*.jpg
            images/**/*.png
          output: dist/images

      - name: Show what was delivered
        env:
          FILES: ${{ steps.hexlode.outputs.files }}
          FAILED: ${{ steps.hexlode.outputs.failed }}
        run: |
          echo "$FILES" | jq -r '.[]'
          echo "$FAILED failed or refused"
```

Pin the action by the full commit SHA of a release, as above. A tag such as `action-v1` follows the
latest 1.x release and can be moved, so whoever can move it decides what runs in your workflow with
its token. Tools such as Dependabot and Renovate keep SHA pins up to date.

## Inputs

| Input                | Required | Default                                   | What it is                                                                                                                        |
| -------------------- | -------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `pipeline`           | yes      |                                           | A `.hexlode` file in the workspace, or a pipeline link.                                                                           |
| `inputs`             | yes      |                                           | Image files, folders or glob patterns, one per line. Folders are read recursively; a pattern that matches nothing fails the step. |
| `output`             | yes      |                                           | The folder to deliver into. It is created when missing.                                                                           |
| `version`            | no       | the CLI release this action was made with | A CLI version such as `0.2.0`, or `latest`.                                                                                       |
| `args`               | no       |                                           | More arguments for `hexlode run`, separated by spaces, such as `--overwrite --jobs 4`. Quoting is not supported.                  |
| `repository`         | no       | `pixelactstudio/hexlode`                  | The repository whose releases hold the CLI.                                                                                       |
| `token`              | no       | `github.token`                            | Used to find the `latest` release and to verify the archive's build provenance through the GitHub API.                            |
| `verify-attestation` | no       | `true`                                    | Verify the archive's build provenance attestation with `gh attestation verify`. Runners without `gh` check the SHA-256 only.      |

## Outputs

| Output      | What it is                                                                                                                                                                                                                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `files`     | The delivered files as a JSON array of paths, each starting with `output`. A pipeline with several Output nodes delivers into a folder per node.                                                                                                                                                    |
| `failed`    | Items that failed at a node, plus inputs and files that were refused.                                                                                                                                                                                                                               |
| `exit-code` | The exit code of `hexlode run`: 0 when everything was delivered, 1 when some items failed, 3 for a pipeline this build cannot run or whose custom node modules were not given or were refused, 4 for input problems or a Hub that cannot be reached, 5 for output problems, 6 when the run stopped. |
| `version`   | The CLI version that ran.                                                                                                                                                                                                                                                                           |

A pipeline with custom nodes needs their modules: pass `--custom-node path/to/node.wasm` for each
in `args`, or `--hub https://api.hexlode.app` to download them, checked against the SHA-256 the
pipeline lists.

The step fails when the exit code is not 0. Use `continue-on-error: true` and the outputs to
decide for yourself.

## Safety

Every input reaches the scripts through the environment, never through the workflow text, so
nothing in a pipeline name or path runs as code. The pipeline and inputs follow `--` on the
command line, so a file named like a flag stays a path. The archive is refused when its SHA-256
differs from the checksum published on the release, which is fetched on every run, so a cached
archive is checked again each time. A downloaded archive is also refused when its build
provenance attestation does not verify. `hexlode run` never writes outside the output folder and keeps
existing files unless `--overwrite` is passed in `args`.
