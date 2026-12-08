#!/usr/bin/env bash
# Downloads a hexlode CLI release archive, checks it against the SHA-256 published next to it,
# and puts the binary in HEXLODE_DIRECTORY.
#
# Environment: HEXLODE_VERSION, HEXLODE_TARGET, HEXLODE_ARCHIVE, HEXLODE_DIRECTORY and
# HEXLODE_REPOSITORY, as resolve.sh wrote them.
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

# Global, so the cleanup trap still sees it once main has returned.
work=""

main() {
  local base expected actual binary_name binary
  base="https://github.com/$HEXLODE_REPOSITORY/releases/download/hexlode-cli-v$HEXLODE_VERSION"
  work="$(mktemp -d)"
  trap 'rm -rf "${work:?}"' EXIT

  curl -fsSL --retry 3 --retry-all-errors -o "$work/$HEXLODE_ARCHIVE" "$base/$HEXLODE_ARCHIVE" ||
    fail "Could not download $HEXLODE_ARCHIVE from the hexlode-cli-v$HEXLODE_VERSION release."
  curl -fsSL --retry 3 --retry-all-errors -o "$work/checksum" "$base/$HEXLODE_ARCHIVE.sha256" ||
    fail "Could not download the checksum of $HEXLODE_ARCHIVE."

  expected="$(head -n 1 "$work/checksum" | cut -d ' ' -f 1 | tr '[:upper:]' '[:lower:]')"
  [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || fail "The checksum file of $HEXLODE_ARCHIVE is damaged."
  actual="$(sha256_of "$work/$HEXLODE_ARCHIVE")"
  [ "$actual" = "$expected" ] || fail "$HEXLODE_ARCHIVE does not match its published SHA-256."

  mkdir -p "$work/extract"
  extract "$work/$HEXLODE_ARCHIVE" "$work/extract"
  case "$HEXLODE_TARGET" in
    *-windows-*) binary_name=hexlode.exe ;;
    *) binary_name=hexlode ;;
  esac
  binary="$work/extract/hexlode-$HEXLODE_VERSION-$HEXLODE_TARGET/$binary_name"
  [ -f "$binary" ] || fail "$HEXLODE_ARCHIVE does not hold $binary_name."

  mkdir -p "$HEXLODE_DIRECTORY"
  cp "$binary" "$HEXLODE_DIRECTORY/$binary_name"
  chmod +x "$HEXLODE_DIRECTORY/$binary_name"
  echo "Installed hexlode $HEXLODE_VERSION ($actual)."
}

main
