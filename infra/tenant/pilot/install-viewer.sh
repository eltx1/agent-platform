#!/bin/bash
# Install only the official noVNC browser modules and their licenses.
# Use a new absolute versioned destination inside a trusted directory.
set -euo pipefail
umask 022
dest=${1:?expected absolute versioned output directory}
[[ "$dest" == /* && ! -e "$dest" && ! -L "$dest" && -d "$(dirname "$dest")" ]] || {
  echo 'Select a new directory under an existing trusted parent' >&2
  exit 1
}
work=$(mktemp -d "$(dirname "$dest")/.novnc.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
pin=63107bd06d9e1f6136ff21aeda8cd62cbf0d433e
git init --quiet --bare "$work/src"
GIT_TERMINAL_PROMPT=0 git -C "$work/src" fetch --quiet --no-tags --depth=1 \
  https://github.com/novnc/noVNC.git refs/tags/v1.7.0
[[ "$(git -C "$work/src" rev-parse 'FETCH_HEAD^{commit}')" == "$pin" ]] || {
  echo 'Unverified noVNC source' >&2
  exit 1
}
mkdir "$work/dist"
git -C "$work/src" archive "$pin" core vendor AUTHORS LICENSE.txt docs/LICENSE.MPL-2.0 |
  tar --no-same-owner --no-same-permissions -xf - -C "$work/dist"
[[ -z "$(find "$work/dist" ! -type d ! -type f -print -quit)" ]]
test -s "$work/dist/vendor/pako/LICENSE"
grep -q 'export default class RFB' "$work/dist/core/rfb.js"
grep -q 'options.wsProtocols' "$work/dist/core/rfb.js"
printf '%s\n' "$pin" > "$work/dist/SOURCE"
find "$work/dist" -type f -exec chmod 0444 {} +
# Moving a directory to its parent must update its .. entry. Lock the
# directory tree only once it has reached the final, fresh destination.
mv -T "$work/dist" "$dest"
find "$dest" -type d -exec chmod 0555 {} +
echo 'Installed noVNC v1.7.0 browser modules'
