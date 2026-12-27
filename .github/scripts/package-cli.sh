#!/usr/bin/env bash
# Packs the built `hexlode` binary for one target into an archive with the licences and readme, and
# writes the archive's SHA-256 next to it.
#   Linux and macOS: hexlode-<version>-<target>.tar.gz
#   Windows:         hexlode-<version>-<target>.zip
# macOS runs this with its own bash 3.2.
set -euo pipefail

usage="Usage: package-cli.sh <target> <version> <output-directory>"
target="${1:?$usage}"
version="${2:?$usage}"
output_directory="${3:?$usage}"
name="hexlode-$version-$target"
staging="$(mktemp -d)/$name"

binary_name() {
  case "$target" in
    *-windows-*) echo hexlode.exe ;;
    *) echo hexlode ;;
  esac
}

readme() {
  if [ -f crates/hexlode-cli/README.md ]; then
    echo crates/hexlode-cli/README.md
  else
    echo README.md
  fi
}

checksum() {
  if command -v sha256sum >/dev/null; then
    sha256sum "$1"
  else
    shasum -a 256 "$1"
  fi
}

main() {
  local binary archive
  binary="target/$target/release/$(binary_name)"
  if [ ! -f "$binary" ]; then
    echo "::error::$binary was not built."
    exit 1
  fi
  mkdir -p "$staging" "$output_directory"
  output_directory="$(cd "$output_directory" && pwd)"
  cp "$binary" "$staging/"
  cp LICENSE "$staging/LICENSE"
  # The binary holds the fonts, and their licence asks to travel with every copy.
  cp crates/hexlode-engine/fonts/OFL.txt "$staging/LICENSE-Poppins.txt"
  cp crates/hexlode-engine/fonts/OFL-Noto.txt "$staging/LICENSE-Noto.txt"
  cp "$(readme)" "$staging/README.md"

  case "$target" in
    *-windows-*)
      archive="$name.zip"
      (cd "$(dirname "$staging")" && 7z a -tzip -bso0 "$output_directory/$archive" "$name")
      ;;
    *)
      archive="$name.tar.gz"
      tar -C "$(dirname "$staging")" -czf "$output_directory/$archive" "$name"
      ;;
  esac

  (cd "$output_directory" && checksum "$archive" >"$archive.sha256")
  echo "Packed $output_directory/$archive"
  cat "$output_directory/$archive.sha256"
}

main
