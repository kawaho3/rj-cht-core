#!/bin/bash

set -eu

pack=${CHT_CONFIG_PACK:-default}
if [[ ! "$pack" =~ ^[a-zA-Z0-9_-]+$ ]]; then
  echo 'build-config: CHT_CONFIG_PACK must be a config directory name' >&2
  exit 1
fi

source_dir="config/$pack"
if [[ ! -f "$source_dir/app_settings.json" && ! -f "$source_dir/app_settings/base_settings.json" ]]; then
  echo "build-config: no app settings found for $pack" >&2
  exit 1
fi

mkdir -p api/build
archive_dir=$(mktemp -d api/build/.default-docs.XXXXXX)
trap 'rm -rf -- "$archive_dir"' EXIT
compile=()
if [[ -f "$source_dir/app_settings/base_settings.json" ]]; then
  compile=(compile-app-settings)
fi

echo "build-config: packaging $pack"

node ./node_modules/.bin/cht \
  --skip-dependency-check \
  --skip-version-check \
  --archive \
  --source="$source_dir" \
  --destination="$archive_dir" \
  "${compile[@]}" \
  upload-app-settings \
  upload-app-forms \
  upload-collect-forms \
  upload-contact-forms \
  upload-training-forms \
  upload-resources \
  upload-custom-translations \
  upload-extension-libs \
  upload-privacy-policies \
  upload-branding

test -s "$archive_dir/settings.doc.json"
rm -rf api/build/default-docs
mv "$archive_dir" api/build/default-docs

echo "build-config: done"

