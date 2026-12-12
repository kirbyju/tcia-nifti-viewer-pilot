#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
revision=7adc29e5c5cb80d64ab99ef28e682cecfa71b4ef
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/source"
curl --fail --silent --show-error --location "https://codeload.github.com/pieper/SlicerLive/tar.gz/$revision" |
  tar -xz --strip-components=1 -C "$tmp/source"
cp viewer.ts "$tmp/source/render/demos/tcia-nifti-viewer.ts"
mkdir -p _site
cp index.html pilot.css tcia-logo.svg LICENSE .nojekyll _site/
cp -R studies _site/
cp "$tmp/source/render/demos/theme.css" _site/viewer.css
npx --yes esbuild@0.25.11 "$tmp/source/render/demos/tcia-nifti-viewer.ts" \
  --bundle --format=esm --platform=browser --outfile=_site/viewer.js
