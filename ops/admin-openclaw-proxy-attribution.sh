#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ $(id -u) = 0 ]]
G=/etc/lord-admin-gate
D=/opt/lord-admin-gate/gate.mjs
V=/etc/nginx/sites-enabled/lord-private-admin.conf
U=lord-private-admin.service
P=/opt/agent-platform/engines/claw-admin/openclaw.json
[[ -f "$D" && -f "$V" && -f "$P" ]]
echo "bcf1cb9457014495a6c482999739c618a422a24beaded7d64c3d4956a3a9902e  $D" | sha256sum -c -
for f in gate-before-proxy.mjs nginx-before-proxy.conf openclaw-before-proxy.json; do [[ ! -e "$G/$f" ]]; done
cp -a "$D" "$G/gate-before-proxy.mjs"
cp -a "$V" "$G/nginx-before-proxy.conf"
cp -a "$P" "$G/openclaw-before-proxy.json"
chmod 600 "$G"/{gate-before-proxy.mjs,nginx-before-proxy.conf,openclaw-before-proxy.json}
# Staging source, with reviewer-tested exact hash.
cat > "$G/gate-new.mjs" <<'LORD_PATCHED_SOURCE'
import http from 'node:http';
import {isIP,BlockList} from 'node:net';
import {randomBytes, createHash, createPublicKey, verify} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const accounts = Object.freeze({'omniroute-admin.lordai.net':24128,'openclaw-admin.lordai.net':24189});
const project='lord-ai-c7113';
const firebase={apiKey:'AIzaSyB8P3ZrmHT5tzf4enRH4YQpKA_rcFRL4Ys',projectId:project,authDomain:project+'.firebaseapp.com',appId:'1:480979524885:web:bde5b499e2b74a3a3a1d1c'};
const certURL='https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const sessionCookie='__Host-lord_gate', challengeCookie='__Host-lord_challenge';
const token=()=>randomBytes(32).toString('base64url');
const digest=s=>createHash('sha256').update(s).digest('hex');
const cookie=(name,value,age)=>name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
const getCookie=(req,name)=>{
 const values=(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(name+'='));
 return values.length===1?values[0].slice(name.length+1):'';
};
function reply(res,status,body='',headers={}){
 res.writeHead(status,{'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Type':'text/plain; charset=utf-8',...headers});res.end(body);
}
function denySocket(socket,status=401){socket.end('HTTP/1.1 '+status+' Unauthorized\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');}
function parseBody(req){return new Promise((resolve,reject)=>{
 let b='';req.setEncoding('utf8');req.on('data',x=>{b+=x;if(b.length>16000){reject(Error('size'));req.destroy()}});req.on('error',reject);req.on('end',()=>{try{resolve(JSON.parse(b))}catch(e){reject(e)}});
});}
export function makeVerifier(fetcher=fetch,now=()=>Date.now(),email=process.env.LORD_ADMIN_EMAIL){
 if(typeof email!=='string'||!/^[a-z0-9][a-z0-9._+-]*@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))throw Error('LORD_ADMIN_EMAIL must be one exact lowercase email');
 let keys=new Map,expiry=0,refreshed=0,pending;
 async function update(){const res=await fetcher(certURL,{signal:AbortSignal.timeout(5000),redirect:'error'});if(!res.ok)throw Error('certs');const next=new Map;
 for(const [kid,pem] of Object.entries(await res.json())){const k=createPublicKey(pem);if(k.asymmetricKeyType==='rsa')next.set(kid,k)}
 if(!next.size)throw Error('empty keys');keys=next;refreshed=now();expiry=refreshed+1000*Math.min(86400,Number(res.headers.get('cache-control')?.match(/max-age=(\d+)/i)?.[1]??300));}
 return async jwt=>{
 if(typeof jwt!=='string'||jwt.length>12000||!/^[-\w]+\.[-\w]+\.[-\w]+$/.test(jwt))throw Error('invalid token');
 const [h,p,s]=jwt.split('.'),hdr=JSON.parse(Buffer.from(h,'base64url').toString());
 if(hdr.alg!=='RS256'||typeof hdr.kid!=='string'||!hdr.kid)throw Error('algorithm');
 if(now()>=expiry||(!keys.has(hdr.kid)&&now()-refreshed>60000)){pending??=update().finally(()=>{pending=undefined});await pending;}
 const k=keys.get(hdr.kid);
 if(!k||!verify('RSA-SHA256',Buffer.from(h+'.'+p),k,Buffer.from(s,'base64url')))throw Error('signature');
 const c=JSON.parse(Buffer.from(p,'base64url').toString()),t=Math.floor(now()/1000),ids=c?.firebase?.identities?.['google.com'];
 if(c.iss!=='https://securetoken.google.com/'+project||c.aud!==project||c.email!==email||c.email_verified!==true||typeof c.sub!=='string'||!c.sub||c.sub.length>128||!Number.isInteger(c.iat)||c.iat>t+5||!Number.isInteger(c.exp)||c.exp<=t||c.iat>=c.exp||!Number.isInteger(c.auth_time)||c.auth_time>t+5||c.auth_time<t-120||c.auth_time>c.iat+5||c.firebase?.sign_in_provider!=='google.com'||c.firebase?.tenant!==undefined||!Array.isArray(ids)||ids.length!==1||typeof ids[0]!=='string'||!ids[0]||ids[0].length>255)throw Error('claims');
 return {sub:ids[0],authTime:c.auth_time,exp:c.exp};
 };
}
function loginHTML(challenge,nonce){
 const conf=JSON.stringify(firebase), ch=JSON.stringify(challenge);
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lord AI private admin</title><style nonce="${nonce}">body{margin:0;background:#10131b;color:white;font:17px system-ui;display:grid;place-items:center;min-height:100vh}main{max-width:420px;padding:32px;text-align:center}button{cursor:pointer;border:0;border-radius:12px;padding:16px;font:inherit;background:#ffb564;color:#121212}p{color:#b7bfd0}</style><main><h1>Lord AI private admin</h1><p>Authorized administrator only.</p><button id="go" disabled>Continue with Google</button><p id="status">Loading sign-in…</p></main><script type="module" nonce="${nonce}">
 import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-app.js';
 import {initializeAuth, inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-auth.js';
 const auth=initializeAuth(initializeApp(${conf}),{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
 const b=document.getElementById('go'),s=document.getElementById('status');b.disabled=false;s.textContent='';
 b.addEventListener('click',async()=>{b.disabled=true;s.textContent='Signing in…';try{const p=new GoogleAuthProvider();p.setCustomParameters({prompt:'select_account'});const result=await signInWithPopup(auth,p);const r=await fetch('/_lord_auth/session',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({challenge:${ch},idToken:await result.user.getIdToken(true)})});await signOut(auth);if(!r.ok)throw Error('Access denied');location.replace('/')}catch(e){s.textContent='Sign-in failed. Reload and use the authorized account.';b.disabled=false}});
 </script></html>`;
}
export function createGate({ports=accounts,verifyID=makeVerifier(),ttl=15*60*1000,now=()=>Date.now()}={}){
 const challenges=new Map,sessions=new Map,proofs=new Map;
 const cleanup=()=>{for(const [k,v] of challenges)if(v.exp<=now())challenges.delete(k);for(const [k,v] of proofs)if(v<=now())proofs.delete(k);for(const [k,v] of sessions)if(v.exp<=now())revoke(k)};
 const interval=setInterval(cleanup,1000).unref();
 function revoke(key){const s=sessions.get(key);if(!s)return;sessions.delete(key);clearTimeout(s.timer);for(const sock of s.sockets)sock.destroy();}
 function hostOf(req){const h=req.headers.host;return Object.hasOwn(ports,h)?h:null}
 function session(req,host){cleanup();const key=digest(getCookie(req,sessionCookie)),s=sessions.get(key);return s?.host===host?{key,s}:null;}
 function challenge(req,res,host){cleanup();if(challenges.size>=2000)return reply(res,429);
 const id=token(),csrf=token(),nonce=token();challenges.set(digest(id),{host,csrf,issued:now(),exp:now()+180000});
 const body=loginHTML(csrf,nonce);reply(res,200,body,{'Content-Type':'text/html; charset=utf-8','Set-Cookie':cookie(challengeCookie,id,180),'Cross-Origin-Opener-Policy':'same-origin-allow-popups','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"' https://www.gstatic.com https://apis.google.com; style-src 'nonce-"+nonce+"'; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://"+firebase.authDomain+"; frame-src https://"+firebase.authDomain+" https://accounts.google.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});
 }
 function reservedCollision(url){try{const raw=url.split('?')[0],decoded=decodeURIComponent(raw),normalized=new URL(decoded,'https://gate.invalid').pathname;return (decoded.includes('/_lord_auth')||normalized.includes('/_lord_auth'))&&!raw.startsWith('/_lord_auth/')}catch{return true}}
 function originOK(req,host){const o=req.headers.origin;return o==='https://'+host||(!o&&(req.method==='GET'||req.method==='HEAD'));}
 function clientIP(req){
 const peer=req.socket.remoteAddress;
 if(peer!=='127.0.0.1'&&peer!=='::1'&&peer!=='::ffff:127.0.0.1')return null;
 const ip=req.headers['x-lord-client-ip'],family=typeof ip==='string'?isIP(ip):0;
 if(!family)return null;
 const forbidden=new BlockList();
 forbidden.addSubnet('0.0.0.0',8,'ipv4');
 forbidden.addSubnet('127.0.0.0',8,'ipv4');
 forbidden.addAddress('::','ipv6');
 forbidden.addAddress('::1','ipv6');
 if(forbidden.check(ip,family===4?'ipv4':'ipv6'))return null;
 return ip;
 }
 function forwarded(req,host,isWS=false){const h={...req.headers};const hop=(h.connection||'').toLowerCase().split(',').map(x=>x.trim());
 for(const k of Object.keys(h))if(k.startsWith('x-forwarded-')||k.startsWith('x-lord-')||k==='forwarded'||k==='x-real-ip'||k==='cf-connecting-ip'||k==='proxy-authorization'||k==='proxy-connection'||hop.includes(k)||['connection','upgrade','keep-alive','te','trailer','transfer-encoding'].includes(k))delete h[k];
 h.host=host;h['x-forwarded-host']=host;h['x-forwarded-proto']='https';h['x-forwarded-port']='443';
 if(host==='openclaw-admin.lordai.net'){const ip=clientIP(req);if(ip){h['x-forwarded-for']=ip;h['x-real-ip']=ip;}}
 if(h.cookie){h.cookie=h.cookie.split(';').map(x=>x.trim()).filter(x=>!x.startsWith(sessionCookie+'=')&&!x.startsWith(challengeCookie+'=')).join('; ');if(!h.cookie)delete h.cookie;}
 if(isWS){h.connection='Upgrade';h.upgrade='websocket';}
 return h;
 }
 function proxy(req,res,host,s){const upstream=http.request({hostname:'127.0.0.1',port:ports[host],method:req.method,path:req.url,headers:forwarded(req,host)},r=>{
 const headers={...r.headers};for(const k of ['connection','keep-alive','transfer-encoding','trailer','upgrade'])delete headers[k];if(headers['set-cookie'])headers['set-cookie']=headers['set-cookie'].filter(v=>!/^\s*__Host-lord_(?:gate|challenge)\s*=/i.test(v));headers['cache-control']='private, no-store, max-age=0';res.writeHead(r.statusCode,headers);r.pipe(res);});
 const kill=()=>upstream.destroy();s.sockets.add(upstream);upstream.on('close',()=>s.sockets.delete(upstream));req.on('aborted',kill);res.on('close',kill);upstream.on('error',()=>{if(!res.headersSent)reply(res,502);else res.destroy()});req.pipe(upstream);}
 const server=http.createServer(async(req,res)=>{
 const host=hostOf(req);if(!host)return reply(res,421);
 if(!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\'))return reply(res,400);
 if(reservedCollision(req.url))return reply(res,404);
 if(!originOK(req,host))return reply(res,403);
 if(req.url==='/_lord_auth/login'&&req.method==='GET')return challenge(req,res,host);
 if(req.url==='/_lord_auth/session'&&req.method==='POST'){
  if(req.headers['content-type']!=='application/json')return reply(res,415);
  const key=digest(getCookie(req,challengeCookie)),c=challenges.get(key);
  if(!c||c.host!==host||c.exp<=now())return reply(res,401);
  challenges.delete(key);
  try{const b=await parseBody(req);if(b.challenge!==c.csrf)throw Error('csrf');
   const proof=await verifyID(b.idToken);if(proof.authTime*1000<c.issued-5000||proof.exp*1000<=now())throw Error('old auth');
   const pk=digest(JSON.stringify([proof.sub,proof.authTime]));cleanup();if(proofs.has(pk)||sessions.size>=1000||proofs.size>=4000)throw Error('replay');
   proofs.set(pk,(proof.authTime+130)*1000);const raw=token(),sk=digest(raw),old=session(req,host);if(old)revoke(old.key);
   const duration=Math.min(ttl,proof.exp*1000-now()),v={host,exp:now()+duration,sockets:new Set()};sessions.set(sk,v);v.timer=setTimeout(()=>revoke(sk),duration).unref();
   return reply(res,200,'OK',{'Set-Cookie':[cookie(sessionCookie,raw,Math.floor(duration/1000)),cookie(challengeCookie,'',0)]});
  }catch{return reply(res,401,'Access denied')}
 }
 const auth=session(req,host);
 if(req.url==='/_lord_auth/logout'&&req.method==='POST'){if(auth)revoke(auth.key);return reply(res,200,'Signed out',{'Set-Cookie':[cookie(sessionCookie,'',0),cookie(challengeCookie,'',0)]});}
 if(req.url.startsWith('/_lord_auth/'))return reply(res,404);
 if(!auth){if(req.method==='GET'&&req.headers.accept?.includes('text/html'))return reply(res,303,'',{'Location':'/_lord_auth/login'});return reply(res,401,'Access denied');}
 if(host==='openclaw-admin.lordai.net'&&!clientIP(req))return reply(res,403,'Proxy client attribution missing');
 return proxy(req,res,host,auth.s);
 });
 server.on('upgrade',(req,socket,head)=>{
 const host=hostOf(req),auth=host&&session(req,host);
 if(!host||!auth||(host==='openclaw-admin.lordai.net'&&!clientIP(req))||req.headers.origin!=='https://'+host||req.headers.upgrade?.toLowerCase()!=='websocket'||!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\')||(req.url.startsWith('/_lord_auth/')||reservedCollision(req.url)))return denySocket(socket);
 const {s}=auth;s.sockets.add(socket);socket.on('close',()=>s.sockets.delete(socket));socket.on('error',()=>socket.destroy());
 const up=http.request({hostname:'127.0.0.1',port:ports[host],method:'GET',path:req.url,headers:forwarded(req,host,true)});
 up.on('upgrade',(r,target,initial)=>{if(socket.destroyed){target.destroy();return;}s.sockets.add(target);target.on('close',()=>{s.sockets.delete(target);socket.destroy()});target.on('error',()=>socket.destroy());socket.on('close',()=>target.destroy());const lines=['HTTP/1.1 101 Switching Protocols'];for(let i=0;i<r.rawHeaders.length;i+=2)lines.push(r.rawHeaders[i]+': '+r.rawHeaders[i+1]);socket.write(lines.join('\r\n')+'\r\n\r\n');if(initial.length)socket.write(initial);if(head.length)target.write(head);socket.pipe(target).pipe(socket);});
 up.on('response',r=>{r.resume();denySocket(socket,502)});up.on('error',()=>socket.destroy());socket.on('close',()=>up.destroy());up.end();
 });
 server.on('close',()=>{clearInterval(interval);for(const k of sessions.keys())revoke(k)});
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)createGate().listen(24201,'127.0.0.1');
LORD_PATCHED_SOURCE
echo "b59b59d070a3e87c95ea24166c1bd66bd94496110ddb8c150bbb8c9ab91303a6  $G/gate-new.mjs" | sha256sum -c -
node --check "$G/gate-new.mjs"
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
peer=net["agent-platform_engines_claw-admin-net"]["Gateway"]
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
