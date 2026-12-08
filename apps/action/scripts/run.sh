#!/usr/bin/env bash
# Runs `hexlode run --json` with the action's inputs and writes the step outputs: files (a JSON
# array of delivered paths), failed (a count) and exit-code. The inputs arrive in the
# environment, never in the script text, so nothing in them runs as code.
#
# Environment: HEXLODE_DIRECTORY, HEXLODE_PIPELINE, HEXLODE_INPUTS (one path or glob pattern per
# line), HEXLODE_OUTPUT, HEXLODE_ARGS, and the runner's RUNNER_OS, RUNNER_TEMP, GITHUB_OUTPUT and
# GITHUB_STEP_SUMMARY.
set -euo pipefail
# `**` matches folders at any depth where the shell supports it (bash 4 and later).
shopt -s globstar 2>/dev/null || true
shopt -s nullglob

fail() {
  echo "::error::$1"
  exit 1
}

trim() {
  local text="$1"
  text="${text%$'\r'}"
  text="${text#"${text%%[![:space:]]*}"}"
  text="${text%"${text##*[![:space:]]}"}"
  printf '%s' "$text"
}

# Expands a glob pattern into the caller's `matches` array.
expand_pattern() {
  # With IFS empty, spaces in the pattern do not split it; only the glob is expanded.
  local IFS=''
  # shellcheck disable=SC2206 # The pattern is expanded on purpose.
  matches=($1)
}

# The delivered files, each as the output folder followed by its path inside it. Several Output
# nodes deliver into folders named after them.
# shellcheck disable=SC2016 # These are jq variables, not shell ones.
files_jq='
  [ (.report.deliveries // []) as $deliveries
    | $deliveries[] as $delivery
    | $delivery.files[]
    | (if ($deliveries | length) > 1
        then (($delivery.folder // "") | split("/") | last | split("\\") | last) + "/"
        else "" end) + .name
    | $output + "/" + . ]'
# The failed items, refused inputs and refused files.
failed_jq='
  (.report.failures // [] | length)
  + (.refusedInputs // [] | length)
  + ([(.report.deliveries // [])[] | (.refused // []) | length] | add // 0)'

main() {
  local binary line summary code files failed
  local inputs=() matches=() extra=()
  [ -n "$HEXLODE_PIPELINE" ] || fail "The pipeline input is empty."
  [ -n "$HEXLODE_OUTPUT" ] || fail "The output input is empty."

  binary="$HEXLODE_DIRECTORY/hexlode"
  if [ "${RUNNER_OS:-}" = Windows ]; then
    binary="$binary.exe"
  fi
  [ -x "$binary" ] || fail "hexlode is not installed in $HEXLODE_DIRECTORY."

  while IFS= read -r line || [ -n "$line" ]; do
    line="$(trim "$line")"
    [ -n "$line" ] || continue
    case "$line" in
      *'*'* | *'?'* | *'['*)
        expand_pattern "$line"
        [ "${#matches[@]}" -gt 0 ] || fail "No file matches $line."
        inputs+=("${matches[@]}")
        ;;
      *) inputs+=("$line") ;;
    esac
  done <<<"$HEXLODE_INPUTS"
  [ "${#inputs[@]}" -gt 0 ] || fail "The inputs input names no file."

  read -r -a extra <<<"$HEXLODE_ARGS" || true

  summary="${RUNNER_TEMP:?}/hexlode-run-$$.json"
  set +e
  # Options come first and `--` ends them, so a pipeline or input named like a flag stays a path.
  "$binary" run --json "--output=$HEXLODE_OUTPUT" ${extra[@]+"${extra[@]}"} -- "$HEXLODE_PIPELINE" "${inputs[@]}" >"$summary"
  code=$?
  set -e

  if jq -e '.report' "$summary" >/dev/null 2>&1; then
    files="$(jq -c --arg output "$HEXLODE_OUTPUT" "$files_jq" "$summary")"
    failed="$(jq -r "$failed_jq" "$summary")"
  else
    files="[]"
    failed=0
  fi
  {
    echo "files=$files"
    echo "failed=$failed"
    echo "exit-code=$code"
  } >>"$GITHUB_OUTPUT"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
      echo "### hexlode run"
      echo
      echo "Delivered $(jq -r 'length' <<<"$files") files into \`$HEXLODE_OUTPUT\`; $failed failed or refused; exit code $code."
    } >>"$GITHUB_STEP_SUMMARY"
  fi
  rm -f "$summary"
  exit "$code"
}

main
