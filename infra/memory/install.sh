#!/usr/bin/env bash
# One-time, opt-in installer for a reviewed x86-64 Linux host. Pinned to
# OpenClaw 2026.12.17's CPU runtime and embedding artifact. Never run by CI.
set -euo pipefail
umask 077
[[ $# == 1 && $1 == --install ]] || { echo 'Usage: bash infra/memory/install.sh --install' >&2; exit 2; }
[[ $(id -u) == 0 && $(uname -sm) == 'Linux x86_64' && -d /run/systemd/system ]] || exit 1
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
dest=/opt/agent-platform/memory
unit=lord-memory.service
file=/etc/systemd/system/$unit
release=/srv/agent-platform/releases/current
node=/opt/agent-platform/bin/node
[[ -x $node && -f $release/lib/personal-memory.mjs && -r $here/check.mjs && -r $here/$unit ]]
id agent-web >/dev/null
[[ $(id -gn agent-web) == agent-web ]]
exec 9>/opt/agent-platform/lord-memory.lock
flock -n 9
for path in "$dest" "$file" /run/lord-memory; do
  [[ ! -e $path && ! -L $path ]] || { echo "Already exists: $path" >&2; exit 1; }
done
[[ $(systemctl show -p LoadState --value "$unit") == not-found ]]
[[ $(df -Pk /opt/agent-platform | awk 'END{print $4}') -gt 1048576 ]]
[[ $(awk '/^MemAvailable:/{print $2}' /proc/meminfo) -gt 1572864 ]]
temp=$(mktemp -d /opt/agent-platform/.lord-memory.XXXXXXXX)
created=no
installed=no
complete=no
cleanup(){
  if [[ $complete != yes ]]; then
    if [[ $installed == yes ]]; then
      systemctl disable --now "$unit" || true
      rm -f -- "$file"
      systemctl daemon-reload || true
    fi
    if [[ $created == yes ]]; then mv -T -- "$dest" "$temp/failed"; fi
  fi
  rm -rf -- "$temp"
}
trap cleanup EXIT
fetch(){
  curl -q --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 900 --retry 2 \
    --max-filesize "$3" --fail --silent --show-error --location --output "$temp/$1" "$2"
  [[ $(stat -c %s "$temp/$1") == "$3" ]]
  printf '%s  %s\n' "$4" "$temp/$1" | sha256sum --check -
}
model=embeddinggemma-2-Q8_0.gguf
fetch llama.tar.gz 'https://github.com/ggml-org/llama.cpp/releases/download/b12774/llama-b12774-bin-ubuntu-x64.tar.gz' \
  23454685 ab5837cca2317cfb7ecb5f85b550934e7355cd9df74cdde6e106581457034dbb
fetch "$model" "https://huggingface.co/ggml-org/embeddinggemma-2-GGUF/resolve/6ea3e3a309d12a4779cfda98b8c19800d2d5da71/$model?download=true" \
  309855456 2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135
install -d -m 0755 "$temp/service" "$temp/service/bin"
tar --extract --gzip --file "$temp/llama.tar.gz" --directory "$temp/service/bin" \
  --strip-components=1 --no-same-owner --no-same-permissions
[[ -f $temp/service/bin/LICENSE && -f $temp/service/bin/llama-server ]]
chmod -R u=rwX,go=rX "$temp/service/bin"
mv -- "$temp/$model" "$temp/service/$model"
chmod 0644 "$temp/service/$model"
install -m 0644 /usr/share/common-licenses/Apache-2.0 "$temp/service/LICENSE.model"
mv -T -- "$temp/service" "$dest"
created=yes
install -m 0644 "$here/$unit" "$file"
installed=yes
systemctl daemon-reload
systemctl start "$unit"
cd "$release"
for i in {1..60}; do
  if runuser -u agent-web -- curl -q --silent --fail --max-time 1 --noproxy '*' \
      --unix-socket /run/lord-memory/embeddings.sock http://localhost/health >/dev/null; then
    runuser -u agent-web -- "$node" --input-type=module <"$here/check.mjs"
    systemctl enable "$unit"
    complete=yes
    exit 0
  fi
  sleep 1
done
echo 'Local embeddings failed readiness, rolling back this installation' >&2
exit 1
