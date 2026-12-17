#!/bin/bash
set -eu
# The two mutually exclusive containers mount the same owner-only browser
# volume. Never inherit the gateway or provider environment into Chromium.
if [[ -f /opt/lord/browser.crt ]]; then
  # Trust only the exact fixture leaf certificate inside this disposable
  # container's NSS database. The profile volume never carries this trust.
  db=/home/node/.pki/nssdb
  if [[ ! -e /tmp/lord-certificate-ready ]]; then
    mkdir -p "$db"
    certutil -N -d "sql:$db" --empty-password
    certutil -A -d "sql:$db" -t 'P,,' -n 'Lord offline pilot' -i /opt/lord/browser.crt
    touch /tmp/lord-certificate-ready
  fi
fi
args=()
for arg in "$@"; do
  case "$arg" in
    --user-data-dir=*) ;;
    --no-sandbox|--disable-web-security|--disable-setuid-sandbox) exit 64 ;;
    *) args+=("$arg") ;;
  esac
done
exec env -i PATH=/usr/bin:/bin HOME=/home/node LANG=C.UTF-8 DISPLAY="${DISPLAY:-}" \
  /usr/bin/chromium --user-data-dir=/opt/lord/runtime/browser/openclaw/user-data --no-first-run --no-default-browser-check "${args[@]}"
