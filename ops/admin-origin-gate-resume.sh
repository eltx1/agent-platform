#!/usr/bin/env bash
set -Eeuo pipefail
G=/etc/lord-admin-gate
D=/opt/lord-admin-gate
V=/etc/nginx/sites-enabled/lord-private-admin.conf
U=/etc/systemd/system/lord-private-admin.service
[[ $(id -u) = 0 && ! -e "$V" && -f "$U" ]] || exit 1
echo "bcf1cb9457014495a6c482999739c618a422a24beaded7d64c3d4956a3a9902e  $D/gate.mjs" | sha256sum -c -
[[ $(openssl x509 -in "$G/origin.crt" -pubkey -noout | sha256sum) = $(openssl pkey -in "$G/origin.key" -pubout | sha256sum) ]] || exit 1
openssl verify -CAfile "$G/cf-root.pem" "$G/origin.crt"
trap 'echo "Failed line $LINENO command: $BASH_COMMAND" >&2' ERR
cleanup() {
  local rc=$?
  echo "FAILED line ${BASH_LINENO[0]}: $BASH_COMMAND" >&2
  trap - ERR
  rm -f "$V"
  nginx -t 2>/tmp/lord-admin-nginx-check.log && systemctl reload nginx || true
  systemctl disable --now lord-private-admin.service || true
  echo "Gate did not pass tests; only new virtual host removed; DNS not touched."
  exit "$rc"
}
trap cleanup ERR
systemctl daemon-reload
systemctl start lord-private-admin.service
for i in $(seq 1 10); do
  if curl -s --max-time 2 -H 'Host: openclaw-admin.lordai.net' http://127.0.0.1:24201/ >/dev/null; then break; fi
  sleep 1
done
systemctl is-active --quiet lord-private-admin.service
direct=$(curl -sS -o /dev/null -w '%{http_code}' -H 'Host: openclaw-admin.lordai.net' http://127.0.0.1:24201/); echo "gate direct $direct"; test "$direct" = 401
# External site only proxies to the gate. Native admin engines are not directly referenced.
cat > "$V" <<'LORD_NGINX'
map $http_upgrade $lord_private_admin_connection {
  default upgrade;
  '' close;
}
server {
  listen 80;
  listen [::]:80;
  server_name omniroute-admin.lordai.net openclaw-admin.lordai.net;
  access_log off;
  return 308 https://$host$request_uri;
}
server {
  listen 443 ssl;
  listen [::]:443 ssl;
  server_name omniroute-admin.lordai.net openclaw-admin.lordai.net;
  ssl_certificate /etc/lord-admin-gate/origin.crt;
  ssl_certificate_key /etc/lord-admin-gate/origin.key;
  ssl_protocols TLSv1.2 TLSv1.3;
  access_log off;
  error_log /var/log/nginx/lord-private-admin.error.log warn;
  add_header Strict-Transport-Security "max-age=31536000" always;
  add_header Cache-Control "private, no-store, max-age=0" always;
  location / {
    proxy_pass http://127.0.0.1:24201;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Origin $http_origin;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $lord_private_admin_connection;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For "";
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-Port 443;
    proxy_set_header Forwarded "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 3600s;
  }
}
LORD_NGINX
chmod 0644 "$V"
nginx -t 2>/tmp/lord-admin-nginx-check.log
systemctl reload nginx
sleep 2
for host in omniroute-admin.lordai.net openclaw-admin.lordai.net; do
  function check_status() {
    local expected="$1"; shift
    local status
    status=$(curl --http1.1 -sS --max-time 8 --cacert "$G/cf-root.pem" --resolve "$host:443:127.0.0.1" -o /dev/null -w '%{http_code}' "$@")
    [[ "$status" = "$expected" ]] || { echo "Expected $expected actual $status at $host"; return 1; }
    echo "$host: $status expected"
  }
  check_status 303 -H 'Accept: text/html' "https://$host/"
  check_status 200 "https://$host/_lord_auth/login"
  check_status 401 "https://$host/api/models"
  check_status 401 -H 'Cookie: __Host-lord_gate=invalid' "https://$host/"
  check_status 401 -H "Origin: https://$host" -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H 'Sec-WebSocket-Version: 13' "https://$host/"
  check_status 403 -H 'Origin: https://wrong.example' -H 'Content-Type: application/json' -d '{}' "https://$host/_lord_auth/session"
done
systemctl enable lord-private-admin.service
trap - ERR
echo "ORIGIN_GATE_UNAUTH_TESTS_PASS. DNS not touched, native engines unchanged."
