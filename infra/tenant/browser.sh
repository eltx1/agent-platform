#!/bin/bash
set -eu
# The two mutually exclusive containers mount the same owner-only browser
# volume. Never inherit the gateway or provider environment into Chromium.
args=()
for arg in "$@"; do
  case "$arg" in
    --user-data-dir=*) ;;
    --no-sandbox|--disable-web-security|--disable-setuid-sandbox) exit 64 ;;
    *) args+=("$arg") ;;
  esac
done
exec env -i PATH=/usr/bin:/bin HOME=/home/node LANG=C.UTF-8 DISPLAY="${DISPLAY:-}" \
  /usr/bin/chromium --user-data-dir=/opt/lord/browser/openclaw/user-data --no-first-run --no-default-browser-check "${args[@]}"
