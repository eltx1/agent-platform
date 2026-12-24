#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $(id -u) = 0 ]]
G=/etc/lord-admin-gate
D=/opt/lord-admin-gate/gate.mjs
V=/etc/nginx/sites-enabled/lord-private-admin.conf
U=lord-private-admin.service
P=/opt/agent-platform/engines/claw-admin/openclaw.json
cmp "$D" "$G/gate-before-proxy.mjs"
cmp "$V" "$G/nginx-before-proxy.conf"
cmp "$P" "$G/openclaw-before-proxy.json"
echo "b59b59d070a3e87c95ea24166c1bd66bd94496110ddb8c150bbb8c9ab91303a6  $G/gate-new.mjs" | sha256sum -c -
python3 - <<'LORD_STAGE_CONFIG'
import copy,datetime,json,os,pathlib,re,stat,subprocess,tempfile,time,http.client,socket
p=pathlib.Path("/opt/agent-platform/engines/claw-admin/openclaw.json")
c="agent-platform-engines-openclaw-1"
g="/home/node/.openclaw"
def run(*args): return subprocess.run(args,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=30).stdout
def inspect():return json.loads(run("docker","inspect",c))[0]
before=inspect()
assert before["State"]["Running"]
net=before["NetworkSettings"]["Networks"]
peer=net["agent-platform-engines_claw-admin-net"]["Gateway"]
assert peer=="172.21.0.1"
def rows():
 return set(run("nsenter","-t",str(before["State"]["Pid"]),"-n","ss","-tnH","state","established","( sport = :18789 )").decode().splitlines())
b=rows()
sock=socket.create_connection(("127.0.0.1",24189),timeout=3)
try:
 time.sleep(.3)
 extra=rows()-b
 assert len(extra)==1 and next(iter(extra)).split()[-1].rsplit(":",1)[0]==peer
finally:sock.close()
print("Observed exact dedicated gateway peer verified:",peer,flush=True)
raw=p.read_bytes()
old=json.loads(raw)
gw=old["gateway"]
assert gw["auth"]["mode"]=="token"
assert gw.get("reload",{}).get("mode","hybrid") in ("hybrid","hot")
assert gw.get("allowRealIpFallback",False) is False
assert "https://openclaw-admin.lordai.net" in gw["controlUi"]["allowedOrigins"]
proxies=gw.get("trustedProxies",[])
assert isinstance(proxies,list) and all("/" not in x and x not in ("0.0.0.0","::","*") for x in proxies)
assert peer not in proxies
updated=copy.deepcopy(old)
updated["gateway"]["trustedProxies"]=proxies+[peer]
st=p.stat()
fd,tmp=tempfile.mkstemp(prefix=".lord-proxy-stage-",suffix=".json",dir=p.parent);os.close(fd)
s=pathlib.Path(tmp)
try:
 s.write_text(json.dumps(updated,indent=2,ensure_ascii=False)+"\n")
 os.chown(s,st.st_uid,st.st_gid); os.chmod(s,stat.S_IMODE(st.st_mode))
 inside=g+"/"+s.name
 chosen=run("docker","exec","-e","OPENCLAW_CONFIG_PATH="+inside,c,"openclaw","config","file").decode().strip()
 assert inside in chosen
 run("docker","exec","-e","OPENCLAW_CONFIG_PATH="+inside,c,"openclaw","config","validate")
 assert p.read_bytes()==raw
 # Atomic directory bind replacement validated against installed CLI.
 since=datetime.datetime.now(datetime.timezone.utc).isoformat()
 os.replace(s,p)
 time.sleep(3)
 live=json.loads(run("docker","exec",c,"cat",g+"/openclaw.json"))
 assert live==updated and live["gateway"]["auth"]==gw["auth"]
 run("docker","exec",c,"openclaw","config","validate")
 after=inspect()
 assert after["RestartCount"]==before["RestartCount"] and after["State"]["StartedAt"]==before["State"]["StartedAt"]
 # Direct trusted network path with actual nonloopback server address; no credentials.
 h={"Host":"openclaw-admin.lordai.net","Origin":"https://openclaw-admin.lordai.net","X-Forwarded-Proto":"https","X-Forwarded-Host":"openclaw-admin.lordai.net","X-Forwarded-For":"51.210.105.79","X-Real-IP":"51.210.105.79"}
 def hit(path):
   conn=http.client.HTTPConnection("127.0.0.1",24189,timeout=6)
   try:
    conn.request("GET",path,headers=h);r=conn.getresponse(); body=r.read(65536)
    return r.status, b"proxy_attribution_required" in body
   finally:conn.close()
 status,attribution=hit("/")
 print("Native forwarded UI status:",status,"proxy attribution error:",attribution,flush=True)
 assert status==200 and not attribution
 status,attribution=hit("/v1/models")
 print("Native protected models without token:",status,"proxy attribution error:",attribution,flush=True)
 assert status in (401,403,404,405) and not attribution
 print("Exact trust IP applied; token, other config, and container start unchanged:",live["gateway"]["trustedProxies"],flush=True)
except BaseException:
 if not s.exists() and p.exists():
   fd2,temp=tempfile.mkstemp(prefix=".lord-proxy-rollback-",suffix=".json",dir=p.parent)
   with os.fdopen(fd2,"wb") as f: f.write(raw);f.flush();os.fsync(f.fileno())
   os.chown(temp,st.st_uid,st.st_gid);os.chmod(temp,stat.S_IMODE(st.st_mode));os.replace(temp,p)
 print("Native trust update failed; original live config preserved/restored",flush=True)
 raise
finally:s.unlink(missing_ok=True)
LORD_STAGE_CONFIG
# Retain existing global real-IP configuration, but use original actual Nginx socket peer. It cannot be forged by request headers.
# The Cloudflare edge address is conservative attribution, never an authentication or authorization mechanism.
python3 - <<'LORD_NGINX_EDIT'
import pathlib
p=pathlib.Path("/etc/nginx/sites-enabled/lord-private-admin.conf")
s=p.read_text()
needle='    proxy_set_header X-Forwarded-For "";'
assert s.count(needle)==1
p.write_text(s.replace(needle,needle+'\n    proxy_set_header X-Lord-Client-IP $realip_remote_addr;'))
LORD_NGINX_EDIT
rollback_ingress() {
  local rc=$?
  trap - ERR
  cp -a "$G/nginx-before-proxy.conf" "$V"; chmod 644 "$V"
  cp -a "$G/gate-before-proxy.mjs" "$D"; chmod 644 "$D"
  nginx -t 2>/tmp/lord-admin-patch-nginx.log && systemctl reload nginx || true
  systemctl restart "$U" || true
  echo "Ingress reverted to prior fail-closed gate; trusted-proxy remains narrowly verified if applied. No other services touched."
  exit "$rc"
}
trap rollback_ingress ERR
nginx -t 2>/tmp/lord-admin-patch-nginx.log
systemctl reload nginx
install -m 0644 "$G/gate-new.mjs" "$D"
systemctl restart "$U"
sleep 2
systemctl is-active --quiet "$U"
for host in omniroute-admin.lordai.net openclaw-admin.lordai.net; do
  check() {
    local expect="$1"; shift
    local status
    status=$(curl --http1.1 -sS --max-time 8 --cacert "$G/cf-root.pem" --resolve "$host:443:127.0.0.1" -o /dev/null -w '%{http_code}' "$@")
    [[ "$status" = "$expect" ]]
    echo "$host: $status expected"
  }
  check 303 -H 'Accept: text/html' "https://$host/"
  check 200 "https://$host/_lord_auth/login"
  check 401 -H 'X-Forwarded-For: 127.0.0.1' -H 'X-Lord-Client-IP: 8.8.8.8' -H 'CF-Connecting-IP: 8.8.8.8' "https://$host/api/models"
  check 401 -H 'Cookie: __Host-lord_gate=invalid' "https://$host/"
  check 401 -H "Origin: https://$host" -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H 'Sec-WebSocket-Version: 13' "https://$host/"
  check 403 -H 'Origin: https://wrong.example' -H 'Content-Type: application/json' -d '{}' "https://$host/_lord_auth/session"
done
trap - ERR
echo "OPENCLAW_PROXY_ATTRIBUTION_PATCH_OK. Native token and pairing unchanged. Owner should refresh Google sign-in due isolated gate restart."
