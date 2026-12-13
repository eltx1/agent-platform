#!/usr/bin/env bash
# Owner-authorized OVH smoke only. Does not install or restart production services.
set -Eeuo pipefail
umask 077
test "$(id -u)" = 0
root="$(cd -- "$(dirname -- "$0")/.." && pwd)"
node=/opt/agent-platform/bin/node
test -x "$node"
test -r /etc/agent-platform/web.env
test -r /etc/agent-platform/broker.env
stage="$(mktemp -d /var/tmp/lordai-smoke.XXXXXX)"
unit="lordai-smoke-broker-$$"
cleanup() {
  systemctl stop "$unit.service" >/dev/null 2>&1 || true
  rm -f -- "$stage/broker.mjs"
  rmdir -- "$stage"
}
trap cleanup EXIT
chgrp agent-web "$stage"
chmod 750 "$stage"
port=24197
if ss -H -ltn "( sport = :$port )" | grep -q .; then echo SMOKE_PORT_IN_USE; exit 1; fi
sed "s/listen(24190, /listen($port, /" "$root/infra/broker.mjs" >"$stage/broker.mjs"
grep -q "listen($port, " "$stage/broker.mjs"
chgrp agent-web "$stage/broker.mjs"; chmod 640 "$stage/broker.mjs"
systemd-run --quiet --collect --unit="$unit" -p User=agent-web -p Group=agent-web \
  -p EnvironmentFile=/etc/agent-platform/broker.env -p PrivateTmp=yes -p ProtectHome=yes \
  -p ProtectSystem=strict -p NoNewPrivileges=yes -p MemoryMax=128M \
  "$node" "$stage/broker.mjs"
for i in {1..20}; do
  if curl --max-time 1 -sS -o /dev/null "http://127.0.0.1:$port/" 2>/dev/null; then break; fi
  sleep .25
done
systemctl is-active --quiet "$unit.service"
env -i PATH=/usr/bin:/bin "$node" --env-file=/etc/agent-platform/web.env --input-type=module - <<'JS'
import {randomUUID} from 'node:crypto';
const env=process.env;
console.log('GOOGLE_WEB_CLIENT='+Boolean(env.GOOGLE_CLIENT_ID));
try{
  const taskId=randomUUID(),workspaceId=randomUUID();
  if(!env.AGENT_BROKER_KEY)throw Error('not_configured');
  const r=await fetch('http://127.0.0.1:24197/run',{
    method:'POST',signal:AbortSignal.timeout(45000),
    headers:{authorization:'Bearer '+env.AGENT_BROKER_KEY,'content-type':'application/json','idempotency-key':taskId},
    body:JSON.stringify({version:2,taskId,workspaceId,prompt:'Return only a CSV with header item,quantity and one row Tea,2. Do not use tools or access the network.',format:'csv'})
  });
  let ok=false;
  if(r.ok){
    const j=await r.json();
    ok=j.taskId===taskId&&j.workspaceId===workspaceId&&typeof j.result==='string'&&/item\s*,\s*quantity/i.test(j.result)&&/tea\s*,\s*2/i.test(j.result);
  }
  console.log('REAL_BROKER_V2='+r.status+':'+(ok?'PASS':'FAIL'));
  if(!ok)process.exitCode=1;
}catch{console.log('REAL_BROKER_V2=ERROR');process.exitCode=1;}
try{
  if(!env.CHAT_GATEWAY_URL||!env.CHAT_GATEWAY_KEY||!env.CHAT_MODEL)throw Error('not_configured');
  const r=await fetch(env.CHAT_GATEWAY_URL,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(35000),
    headers:{authorization:'Bearer '+env.CHAT_GATEWAY_KEY,'content-type':'application/json'},
    body:JSON.stringify({model:env.CHAT_MODEL,messages:[{role:'user',content:'Reply with exactly LORD_CHAT_OK.'}],stream:true,max_tokens:32})
  });
  const sse=r.ok&&((r.headers.get('content-type')||'').includes('text/event-stream'));
  if(sse){
    const transcript=await r.text();
    const chunks=transcript.split(/\r?\n/).flatMap(line=>{
      if(!line.startsWith('data:'))return [];
      try{return [JSON.parse(line.slice(5).trim()).choices?.[0]?.delta?.content??''];}catch{return [];}
    }).join('');
    const ok=chunks.includes('LORD_CHAT_OK');
    console.log('REAL_CHAT_SSE='+r.status+':'+(ok?'PASS':'BAD_RESPONSE'));
    if(!ok)process.exitCode=1;
  }else{
    await r.body?.cancel();
    console.log('REAL_CHAT_SSE='+r.status+':UNVERIFIED');
    process.exitCode=1;
  }
}catch{console.log('REAL_CHAT_SSE=ERROR');process.exitCode=1;}
JS
(cd "$root"; env -i PATH=/usr/bin:/bin "$node" --test test/agent-durable.test.mjs test/chat-budget.test.mjs test/google-link.test.mjs)
echo OVH_ISOLATED_SMOKE_OK
