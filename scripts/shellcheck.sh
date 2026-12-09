#!/usr/bin/env bash
# Runs ShellCheck on every tracked shell script, or on the scripts passed as arguments.
set -euo pipefail

shellcheck_image="koalaman/shellcheck:v0.11.0@sha256:61862eba1fcf09a484ebcc6feea46f1782532571a34ed51fedf90dd25f925a8d"
repository_root="$(git rev-parse --show-toplevel)"

tracked_shell_files() {
  git -C "$repository_root" ls-files -- '*.sh' ':!:.claude/**' ':!:.agents/**'
}

requested_shell_files() {
  local file
  for file in "$@"; do
    [[ "$file" == *.sh ]] || continue
    [ -f "$repository_root/$file" ] && printf '%s\n' "$file"
  done
}

main() {
  local files=()
  if [ "$#" -gt 0 ]; then
    mapfile -t files < <(requested_shell_files "$@")
  else
    mapfile -t files < <(tracked_shell_files)
  fi
  if [ "${#files[@]}" -eq 0 ]; then
    echo "No shell scripts to check."
    return
  fi
  docker run --rm -v "$repository_root:/repo:ro" -w /repo "$shellcheck_image" --format=gcc --external-sources "${files[@]}"
}

main "$@"
