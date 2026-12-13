#!/usr/bin/env bash
# Lord AI only. No VPS reboot; no changes to Horus, AYIN, WordPress, or Google.
set -Eeuo pipefail
umask 077
[[ $(id -u) == 0 ]]
base=/srv/agent-platform
release=$base/releases
repo=$base/agent-release/repo.git
old=2e7eab1547da2dcd653502da4e0b49c33f1272b3
candidate=d10dfa3b03c6acd0b20775f6f32b9b4b3a6f7536
node=/opt/agent-platform/bin/node
envfile=/etc/agent-platform/web.env
broker=/opt/agent-platform/broker.mjs
root=$(cd -- "$(dirname -- "$0")/.." && pwd)
timer=agent-platform-sync.timer
sync=agent-platform-sync.service
web=agent-platform-web.service
worker=agent-platform-agent.service
brokersvc=agent-platform-broker.service
unit=/etc/systemd/system/$worker
backup_base=$base/rollout-backups
export GIT_SSH_COMMAND="ssh -F /dev/null -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/etc/agent-platform/github_known_hosts -i $base/agent-release/.ssh/repository"
readgit(){ sudo -n -u agent-release env GIT_SSH_COMMAND="$GIT_SSH_COMMAND" git --git-dir="$repo" "$@"; }
[[ $(readlink "$release/current") == "$old" ]] || { echo UNEXPECTED_LIVE_REVISION; exit 1; }
systemctl is-active --quiet "$web" "$brokersvc"
if [[ ${1:-} == arm ]]; then
  systemctl stop "$timer"
  if systemctl is-active --quiet "$sync"; then systemctl start "$timer"; echo RELEASE_ALREADY_RUNNING; exit 1; fi
  echo READY_FOR_GITHUB_APPROVED_MERGE
  exit 0
fi
[[ ${1:-} == apply && ${2:-} =~ ^[a-f0-9]{40}$ ]] || exit 2
expected=$2
if systemctl is-active --quiet "$timer"; then echo RELEASE_TIMER_NOT_PAUSED; exit 1; fi
if systemctl is-active --quiet "$sync" || systemctl is-active --quiet "$worker"; then echo UNEXPECTED_ACTIVE_RELEASE_OR_WORKER; exit 1; fi
seen=$(readgit ls-remote git@github.com:eltx1/agent-platform.git refs/heads/release/staging | cut -f1)
[[ "$seen" == "$expected" ]] || { echo APPROVED_RELEASE_NOT_PROMOTED; exit 1; }
readgit fetch -q --depth=1 git@github.com:eltx1/agent-platform.git refs/heads/release/staging:refs/lordai-approved
readgit fetch -q --depth=1 git@github.com:eltx1/agent-platform.git refs/heads/fix/lord-ai-workspace-reliability-dec13:refs/lordai-test-player
[[ $(readgit rev-parse refs/lordai-test-player) == "$candidate" ]]
[[ $(readgit rev-parse refs/lordai-approved) == "$expected" ]]
[[ $(readgit rev-parse "$candidate^{tree}") == $(readgit rev-parse "$expected^{tree}") ]] || { echo SOURCE_TREE_DIFFERS; exit 1; }
cmp -s "$root/infra/broker.mjs" <(readgit show "$candidate:infra/broker.mjs")
cmp -s "$root/infra/agent-platform-agent.service" <(readgit show "$candidate:infra/agent-platform-agent.service")
test ! -e "$unit"
install -d -m 700 "$backup_base"
bak=$(mktemp -d "$backup_base/release.XXXXXX")
cp -p "$envfile" "$bak/web.env"
cp -p "$broker" "$bak/broker.mjs"
printf '%s\n' "$old" > "$bak/previous-release"
export LORD_BACKUP="$bak/workspace.sqlite"
env -i PATH=/usr/bin:/bin LORD_BACKUP="$LORD_BACKUP" "$node" --env-file="$envfile" --input-type=module - <<'JS'
import {DatabaseSync,backup} from 'node:sqlite';
import {resolve} from 'node:path';
const f=process.env.DB_PATH;
if(!f||!resolve(f).startsWith('/srv/agent-platform/web-data/'))throw Error('unexpected database location');
const db=new DatabaseSync(f,{readOnly:true,timeout:5000});
const busy=()=>db.prepare("SELECT (SELECT count(*) FROM agent_jobs WHERE state='running') +(SELECT count(*) FROM inference_uses WHERE state='reserved') AS n").get().n;
if(busy()) {console.log('ACTIVE_USER_WORK: rollout not started');process.exit(3);}
await backup(db,process.env.LORD_BACKUP);
if(busy()) {console.log('ACTIVE_USER_WORK: rollout not started');process.exit(3);}
db.close();
console.log('DATABASE_BACKUP_OK');
JS
rollback(){
  trap - ERR
  set +e
  systemctl stop "$worker" "$web"
  cp -p "$bak/web.env" "$envfile"; cp -p "$bak/broker.mjs" "$broker"
  rm -f "$unit"
  systemctl daemon-reload
  ln -sfn "$old" "$release/.current-next"; mv -Tf "$release/.current-next" "$release/current"
  systemctl restart "$brokersvc" "$web" agent-platform-video.service
  curl -fsS --retry 3 --retry-delay 1 http://127.0.0.1:24417/health || true
  echo ROLLED_BACK_TIMER_PAUSED
  exit 1
}
trap rollback ERR
systemctl stop "$web"
install -m 644 "$root/infra/broker.mjs" "$broker"
install -m 644 "$root/infra/agent-platform-agent.service" "$unit"
sed -i '/^AGENT_WORKER_MODE=/d;/^AGENT_EXTENDED_PROTOCOL=/d;/^CHAT_GATEWAY_STREAM=/d' "$envfile"
printf '\nAGENT_WORKER_MODE=external\nAGENT_EXTENDED_PROTOCOL=1\nCHAT_GATEWAY_STREAM=0\n' >> "$envfile"
systemctl daemon-reload
systemctl restart "$brokersvc"
systemctl is-active --quiet "$brokersvc"
systemctl start "$sync"
[[ $(readlink "$release/current") == "$expected" ]]
systemctl enable --now "$worker"
systemctl is-active --quiet "$web" "$worker" "$brokersvc"
"$node" --input-type=module - <<'JS'
const r=await fetch('http://127.0.0.1:24417/api/state');
const d=await r.json();
if(!r.ok||!d.agentReady||!d.agentExtended||!d.inference)throw Error('unhealthy staged features');
console.log('APP_CHAT_AGENT_READY');
JS
trap - ERR
systemctl start "$timer"
printf 'LORDAI_CORE_DEPLOYED %s\n' "$expected"
