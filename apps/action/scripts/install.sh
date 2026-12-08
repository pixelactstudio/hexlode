#!/usr/bin/env bash
# Installs a hexlode CLI release for this run. The archive comes from the cache or the release, and
# is checked on every run against the SHA-256 published on the release, so a cache entry that was
# tampered with is never run. A downloaded archive's build provenance is verified with
# `gh attestation verify` when asked and `gh` is installed. The binary is unpacked into a fresh
# folder, written to the `directory` step output.
#
# Environment: HEXLODE_VERSION, HEXLODE_TARGET, HEXLODE_ARCHIVE and HEXLODE_CACHE_DIRECTORY, as
# resolve.sh wrote them, HEXLODE_REPOSITORY, HEXLODE_TOKEN, HEXLODE_VERIFY_ATTESTATION (`true` or
# `false`), and the runner's RUNNER_TEMP and GITHUB_OUTPUT.
set -euo pipefail

fail() {
  echo "::error::$1"
  exit 1
}

sha256_of() {
  if command -v sha256sum >/dev/null; then
    sha256sum "$1" | cut -d ' ' -f 1
  else
    shasum -a 256 "$1" | cut -d ' ' -f 1
  fi
}

extract() {
  local archive="$1" destination="$2"
  case "$archive" in
    *.zip)
      if command -v unzip >/dev/null; then
        unzip -q "$archive" -d "$destination"
      else
        7z x -bso0 "-o$destination" "$archive"
      fi
      ;;
    *) tar -xzf "$archive" -C "$destination" ;;
  esac
}

verify_attestation() {
  local archive="$1"
  case "${HEXLODE_VERIFY_ATTESTATION:-true}" in
    false) return 0 ;;
    true) ;;
    *) fail "The verify-attestation input must be true or false." ;;
  esac
  if ! command -v gh >/dev/null; then
    echo "::warning::gh is not installed, so the build provenance of $HEXLODE_ARCHIVE was not verified. Its SHA-256 was."
    return 0
  fi
  GH_TOKEN="${HEXLODE_TOKEN:-}" gh attestation verify "$archive" --repo "$HEXLODE_REPOSITORY" >/dev/null ||
    fail "$HEXLODE_ARCHIVE has no build provenance attestation from $HEXLODE_REPOSITORY that verifies."
  echo "Verified the build provenance of $HEXLODE_ARCHIVE."
}

# Global, so the cleanup trap still sees it once main has returned.
work=""

main() {
  local base expected actual cached archive binary_name binary directory
  base="https://github.com/$HEXLODE_REPOSITORY/releases/download/hexlode-cli-v$HEXLODE_VERSION"
  work="$(mktemp -d)"
  trap 'rm -rf "${work:?}"' EXIT

  # The checksum is fetched from the release every time; the cache never supplies it.
  curl -fsSL --retry 3 --retry-all-errors -o "$work/checksum" "$base/$HEXLODE_ARCHIVE.sha256" ||
    fail "Could not download the checksum of $HEXLODE_ARCHIVE."
  expected="$(head -n 1 "$work/checksum" | cut -d ' ' -f 1 | tr '[:upper:]' '[:lower:]')"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || fail "The checksum file of $HEXLODE_ARCHIVE is damaged."

  cached="$HEXLODE_CACHE_DIRECTORY/$HEXLODE_ARCHIVE"
  archive=""
  if [ -f "$cached" ]; then
    if [ "$(sha256_of "$cached")" = "$expected" ]; then
      archive="$cached"
    else
      echo "::warning::The cached $HEXLODE_ARCHIVE does not match its published SHA-256, so it is downloaded again."
      rm -f "$cached"
    fi
  fi
  if [ -z "$archive" ]; then
    curl -fsSL --retry 3 --retry-all-errors -o "$work/$HEXLODE_ARCHIVE" "$base/$HEXLODE_ARCHIVE" ||
      fail "Could not download $HEXLODE_ARCHIVE from the hexlode-cli-v$HEXLODE_VERSION release."
    actual="$(sha256_of "$work/$HEXLODE_ARCHIVE")"
    [ "$actual" = "$expected" ] || fail "$HEXLODE_ARCHIVE does not match its published SHA-256."
    verify_attestation "$work/$HEXLODE_ARCHIVE"
    mkdir -p "$HEXLODE_CACHE_DIRECTORY"
    cp "$work/$HEXLODE_ARCHIVE" "$cached"
    archive="$work/$HEXLODE_ARCHIVE"
  fi

  mkdir -p "$work/extract"
  extract "$archive" "$work/extract"
  case "$HEXLODE_TARGET" in
    *-windows-*) binary_name=hexlode.exe ;;
    *) binary_name=hexlode ;;
  esac
  binary="$work/extract/hexlode-$HEXLODE_VERSION-$HEXLODE_TARGET/$binary_name"
  [ -f "$binary" ] || fail "$HEXLODE_ARCHIVE does not hold $binary_name."

  # A new folder for every run: mkdir fails rather than reuse one that is already there.
  directory="${RUNNER_TEMP:?}/hexlode-$$-$RANDOM"
  mkdir "$directory"
  cp "$binary" "$directory/$binary_name"
  chmod +x "$directory/$binary_name"
  echo "directory=$directory" >>"$GITHUB_OUTPUT"
  echo "Installed hexlode $HEXLODE_VERSION ($expected)."
}

main
