#!/bin/bash
# One-time, explicit cutover, never run by the release synchronizer.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
die(){ echo "$1" >&2; exit 1; }
candidate(){
  python3 -I - "$1" <<'PY'
from pathlib import Path
import sys
raw=Path(sys.argv[1]).read_bytes()
header=rb'location ~ ^/(?:ads|app-ads)\.txt$ {'+b'\n'
old=header+b'''    proxy_set_header Host blog.lordai.net;
    proxy_set_header X-Forwarded-Proto https;
    proxy_pass http://127.0.0.1:8080;
}
'''
new=rb'''location = /ads.txt {
    proxy_intercept_errors on;
    error_page 404 = @legacy_seller_file;
    proxy_pass http://127.0.0.1:24417;
}
location = /app-ads.txt {
    proxy_intercept_errors on;
    error_page 404 = @no_app_seller_file;
    proxy_pass http://127.0.0.1:24417;
}
location @no_app_seller_file {
    default_type text/plain;
    return 404 "No app seller file configured.\n";
}
location @legacy_seller_file {
'''+old[len(header):]
if raw.count(header)!=1 or raw.count(old)!=1 or any(v in raw for v in [b'@legacy_seller_file',b'@no_app_seller_file',b'/ads.txt',b'/app-ads.txt']) or not (b'\n'+old in b'\n'+raw):
    sys.exit('Expected one exact old seller block. No changes made.')
sys.stdout.buffer.write(raw.replace(old,new,1))
PY
}
if [[ $# == 2 && $1 == --preview ]]; then candidate "$2"; exit; fi
[[ $# == 2 && $1 == --apply && $2 =~ ^[a-f0-9]{40}$ && $EUID == 0 ]] ||
  die 'Usage: --preview SNIPPET or --apply RELEASE_SHA (root)'
base=/srv/agent-platform
locations=/etc/nginx/lordai-platform.locations
[[ -f $locations && $(realpath "$locations") == "$locations" && $(stat -c %u "$locations") == 0 ]]
grep -Fq "include $locations;" /etc/nginx/sites-enabled/lordai.net.conf
[[ -f $base/agent-release/sync.lock && ! -L $base/agent-release/sync.lock ]]
exec 9<"$base/agent-release/sync.lock"
flock -w 20 9
[[ $(realpath "$base/releases/current") == "$base/releases/$2" ]]
pid=$(systemctl show -p MainPID --value agent-platform-web)
[[ $pid =~ ^[1-9][0-9]*$ && $(readlink "/proc/$pid/cwd") == "$base/releases/$2" ]]
systemctl is-active --quiet nginx
nginx -t -q
save=$(mktemp -d /var/backups/lord-sellers.XXXXXXXX)
echo "Protected backup: $save"
cp -a "$locations" "$save/original"
candidate "$save/original" > "$save/candidate"

# Use only loopback, the exact HTTPS host and no redirects. Never import the
# WordPress fallback into the database. Keep both preflight responses.
probe(){
  local endpoint=$1 name=$2 dst=$3 url
  if [[ $endpoint == node ]]; then url=http://127.0.0.1:24417; else url=https://lordai.net; fi
  curl -q --noproxy '*' --resolve lordai.net:443:127.0.0.1 -H 'Host: lordai.net' \
    --max-time 8 --max-filesize 1048576 -sS "$url/$name" -o "$save/$dst" \
    -w '%{http_code} %{content_type}\n%{redirect_url}' > "$save/$dst.meta"
}
plain(){
  grep -Eiq '^200 text/plain(;|$)' "$save/$1.meta" &&
    ! grep -q '[<>]' "$save/$1" &&
    grep -Eiq '^[[:space:]]*[a-z0-9.-]+[[:space:]]*,[^,]+,[[:space:]]*(DIRECT|RESELLER)([,;#[:space:]]|$)' "$save/$1"
}
missing_app(){
  local meta="$save/old-app-ads.txt.meta"
  grep -Eiq '^(200 text/html(;|$)|404 )' "$meta" ||
    { grep -Eq '^(301|302|307|308) ' "$meta" &&
      [[ $(sed -n '2p' "$meta") == https://blog.lordai.net/ ]]; }
}
for name in ads.txt app-ads.txt; do
  probe host "$name" "old-$name"
  probe node "$name" "node-$name"
  if plain "old-$name"; then
    if plain "node-$name"; then
      cmp -s "$save/old-$name" "$save/node-$name" || die "Review differing seller declarations for $name first"
    fi
  elif [[ $name == ads.txt ]]; then
    die 'Expected a valid existing web seller file'
  elif ! missing_app || grep -Eiq '^[[:space:]]*[a-z0-9.-]+[[:space:]]*,[^,]+,[[:space:]]*(DIRECT|RESELLER)' "$save/old-$name"; then
    die 'Unexpected previous app seller response. Review it before activation.'
  fi
  if ! plain "node-$name"; then
    grep -q '^404 ' "$save/node-$name.meta" && grep -Fqx '{"error":"not_configured"}' "$save/node-$name" ||
      die "Unexpected application response for $name"
    if [[ $name == app-ads.txt ]] && plain "old-$name"; then
      die 'Existing app seller route requires review. Preserve any existing sellers before activation.'
    fi
  fi
done
tmp=
swap(){
  tmp=$(mktemp /etc/nginx/.lord-sellers.XXXXXXXX) || return 1
  cp -a "$save/original" "$tmp" && cat "$1" > "$tmp" &&
    cmp -s "$locations" "$2" && mv -T "$tmp" "$locations" || return 1
  tmp=
}
recover(){
  trap - EXIT HUP INT TERM
  [[ -z $tmp ]] || rm -f -- "$tmp"
  if ! cmp -s "$save/original" "$locations"; then
    swap "$save/original" "$save/candidate" && nginx -t -q && systemctl reload nginx ||
      die "Recovery needs manual review. Check $save for concurrent changes."
  fi
  die 'Activation failed. Original routing restored.'
}
trap recover EXIT
trap 'exit 1' HUP INT TERM
swap "$save/candidate" "$save/original"
nginx -t -q
systemctl reload nginx
verify(){
  local name=$1
  probe host "$name" "live-$name" || return 1
  if plain "node-$name"; then
    plain "live-$name" && cmp -s "$save/node-$name" "$save/live-$name"
  elif plain "old-$name"; then
    plain "live-$name" && cmp -s "$save/old-$name" "$save/live-$name"
  else
    grep -Eiq '^404 text/plain(;|$)' "$save/live-$name.meta" && grep -Fqx 'No app seller file configured.' "$save/live-$name"
  fi
}
for i in {1..8}; do
  if verify ads.txt && verify app-ads.txt && systemctl is-active --quiet nginx; then
    trap - EXIT HUP INT TERM
    echo 'Verified the apex seller routes over loopback HTTPS.'
    exit 0
  fi
  sleep 1
done
exit 1
