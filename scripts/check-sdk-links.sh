#!/usr/bin/env bash
# Checks that every CDN link to the SDK names the minor version that is on npm. The links are edited
# by hand, after a new version is published: the website deploys before that, and a link to a
# version that npm does not have yet would break the websites that copy it.
set -euo pipefail

published="$(npm view @hexlode/sdk version)"
wanted="@hexlode/sdk@${published%.*}/"
links="$(grep -rnoE 'cdn\.jsdelivr\.net/npm/@hexlode/sdk[^"`]*' README.md apps/web/src packages/sdk/README.md --include='*.ts' --include='*.mdx' --include='*.md')"
if wrong="$(grep -vF "$wanted" <<<"$links")"; then
  echo "npm has @hexlode/sdk $published, so these links should name ${wanted%/}:" >&2
  echo "$wrong" >&2
  exit 1
fi
echo "Every link names ${wanted%/}."
