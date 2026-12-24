#!/usr/bin/env bash
# Isolated, manually invoked origin gateway; no default branch deployment.
set -Eeuo pipefail
[[ $(id -u) = 0 ]] || { echo "Run via sudo"; exit 1; }
umask 077
G=/etc/lord-admin-gate
D=/opt/lord-admin-gate
V=/etc/nginx/sites-enabled/lord-private-admin.conf
U=/etc/systemd/system/lord-private-admin.service
[[ -s "$G/origin.key" ]] || { echo "Missing locally generated origin key"; exit 1; }
[[ ! -e "$V" && ! -e "$U" && ! -e "$D" ]] || { echo "Existing gate installation found; no changes"; exit 1; }
[[ -x /usr/local/bin/node ]] || { echo "Node missing"; exit 1; }
nginx -t
for port in 24128 24189; do
  ss -ltnH "sport = :$port" | grep -F "127.0.0.1:$port" >/dev/null || { echo "Upstream port $port not loopback-known"; exit 1; }
  [[ $(ss -ltnH "sport = :$port" | wc -l) -eq 1 ]] || { echo "Unexpected upstream listener"; exit 1; }
done
[[ -z $(ss -ltnH "sport = :24201") ]] || { echo "Gate port already in use"; exit 1; }
install -d -m 0700 "$G"
chmod 0600 "$G/origin.key"
cat > "$G/origin.crt" <<'LORD_ORIGIN_CERT'
-----BEGIN CERTIFICATE-----
MIID8jCCAtqgAwIBAgIUalerAC7jHek8D2MlMlsHXepi4aUwDQYJKoZIhvcNAQEL
BQAwgYsxCzAJBgNVBAYTAlVTMRkwFwYDVQQKExBDbG91ZEZsYXJlLCBJbmMuMTQw
MgYDVQQLEytDbG91ZEZsYXJlIE9yaWdpbiBTU0wgQ2VydGlmaWNhdGUgQXV0aG9y
aXR5MRYwFAYDVQQHEw1TYW4gRnJhbmNpc2NvMRMwEQYDVQQIEwpDYWxpZm9ybmlh
MB4XDTI2MTIyNDAwMjIwMFoXDTQxMTIyMDAwMjIwMFowYjEZMBcGA1UEChMQQ2xv
dWRGbGFyZSwgSW5jLjEdMBsGA1UECxMUQ2xvdWRGbGFyZSBPcmlnaW4gQ0ExJjAk
BgNVBAMTHUNsb3VkRmxhcmUgT3JpZ2luIENlcnRpZmljYXRlMFkwEwYHKoZIzj0C
AQYIKoZIzj0DAQcDQgAEyDkUf3+W8pnS3lY0smypXFGK8S4iQIO1KrtQepjaGDwv
dWA5CaHA3FAjyWfh3FHAiFUWPA4c3Sdj+03azboEDaOCAT8wggE7MA4GA1UdDwEB
/wQEAwIFoDAdBgNVHSUEFjAUBggrBgEFBQcDAgYIKwYBBQUHAwEwDAYDVR0TAQH/
BAIwADAdBgNVHQ4EFgQUl4DkLEXYdj8wWmKPNKLn6EMErCwwHwYDVR0jBBgwFoAU
JOhTV118NECHqeuU27rhFnj8KaQwQAYIKwYBBQUHAQEENDAyMDAGCCsGAQUFBzAB
hiRodHRwOi8vb2NzcC5jbG91ZGZsYXJlLmNvbS9vcmlnaW5fY2EwQAYDVR0RBDkw
N4Iab21uaXJvdXRlLWFkbWluLmxvcmRhaS5uZXSCGW9wZW5jbGF3LWFkbWluLmxv
cmRhaS5uZXQwOAYDVR0fBDEwLzAtoCugKYYnaHR0cDovL2NybC5jbG91ZGZsYXJl
LmNvbS9vcmlnaW5fY2EuY3JsMA0GCSqGSIb3DQEBCwUAA4IBAQCVFMta4dK8E0pe
jm7dhgP1iVzANkUrV7A54cSpgaOOh2dPqEXrRuefJ/CB/67FdrEngpLr55uXml52
s3l6pLyp//HNlmsEe1HzoER/i7egO0NvX07i0UZz9qNaST4WZxtbySGIubeM2c77
kGD1l59AOlS+nek4VmW+cXt4vaOAEYZFN8e0voCHSMz7jSZO5rk+ABaQVifHtbw/
oejm79IP41pUidKGYgWBzJAUz64UuZKRz3biGmjh1lO7Ss7NzhXbzwGbcnRSghXg
utvMipYjM5nprGrh3SbTemVOzOULAmVZ6TN8qKcIqq6/3n/eNU4aZISS5QGJ8AMX
mwCF2T0/
-----END CERTIFICATE-----
LORD_ORIGIN_CERT
[[ $(openssl x509 -in "$G/origin.crt" -pubkey -noout | sha256sum) = $(openssl pkey -in "$G/origin.key" -pubout | sha256sum) ]] || { echo "Certificate public key mismatch"; exit 1; }
curl -fsSL --proto '=https' --max-time 20 https://developers.cloudflare.com/ssl/static/origin_ca_rsa_root.pem -o "$G/cf-root.pem"
openssl verify -CAfile "$G/cf-root.pem" "$G/origin.crt"
for host in omniroute-admin.lordai.net openclaw-admin.lordai.net; do
  openssl x509 -in "$G/origin.crt" -checkhost "$host" -noout
done
read -r -p "Exact administrator Google email: " allowed
[[ "$allowed" =~ ^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]+$ ]] || { echo "Invalid email"; exit 1; }
printf 'LORD_ADMIN_EMAIL=%s\n' "$allowed" > "$G/runtime.env"
chmod 0600 "$G/runtime.env"
install -d -m 0755 "$D"
cat > "$D/gate.mjs" <<'LORD_GATE_SOURCE'
import http from 'node:http';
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
 function forwarded(req,host,isWS=false){const h={...req.headers};const hop=(h.connection||'').toLowerCase().split(',').map(x=>x.trim());
 for(const k of Object.keys(h))if(k.startsWith('x-forwarded-')||k.startsWith('x-lord-')||k==='forwarded'||k==='proxy-authorization'||k==='proxy-connection'||hop.includes(k)||['connection','upgrade','keep-alive','te','trailer','transfer-encoding'].includes(k))delete h[k];
 h.host=host;h['x-forwarded-host']=host;h['x-forwarded-proto']='https';h['x-forwarded-port']='443';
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
 return proxy(req,res,host,auth.s);
 });
 server.on('upgrade',(req,socket,head)=>{
 const host=hostOf(req),auth=host&&session(req,host);
 if(!host||!auth||req.headers.origin!=='https://'+host||req.headers.upgrade?.toLowerCase()!=='websocket'||!req.url?.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\')||(req.url.startsWith('/_lord_auth/')||reservedCollision(req.url)))return denySocket(socket);
 const {s}=auth;s.sockets.add(socket);socket.on('close',()=>s.sockets.delete(socket));socket.on('error',()=>socket.destroy());
 const up=http.request({hostname:'127.0.0.1',port:ports[host],method:'GET',path:req.url,headers:forwarded(req,host,true)});
 up.on('upgrade',(r,target,initial)=>{if(socket.destroyed){target.destroy();return;}s.sockets.add(target);target.on('close',()=>{s.sockets.delete(target);socket.destroy()});target.on('error',()=>socket.destroy());socket.on('close',()=>target.destroy());const lines=['HTTP/1.1 101 Switching Protocols'];for(let i=0;i<r.rawHeaders.length;i+=2)lines.push(r.rawHeaders[i]+': '+r.rawHeaders[i+1]);socket.write(lines.join('\r\n')+'\r\n\r\n');if(initial.length)socket.write(initial);if(head.length)target.write(head);socket.pipe(target).pipe(socket);});
 up.on('response',r=>{r.resume();denySocket(socket,502)});up.on('error',()=>socket.destroy());socket.on('close',()=>up.destroy());up.end();
 });
 server.on('close',()=>{clearInterval(interval);for(const k of sessions.keys())revoke(k)});
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)createGate().listen(24201,'127.0.0.1');
LORD_GATE_SOURCE
chmod 0644 "$D/gate.mjs"
node --check "$D/gate.mjs"
echo "Expected reviewed source SHA256: bcf1cb9457014495a6c482999739c618a422a24beaded7d64c3d4956a3a9902e"
echo "bcf1cb9457014495a6c482999739c618a422a24beaded7d64c3d4956a3a9902e  $D/gate.mjs" | sha256sum -c -
cat > "$U" <<'LORD_UNIT'
[Unit]
Description=Lord AI private administrator Google gate
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
ExecStart=/usr/local/bin/node /opt/lord-admin-gate/gate.mjs
EnvironmentFile=/etc/lord-admin-gate/runtime.env
DynamicUser=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
NoNewPrivileges=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
MemoryMax=256M
Restart=on-failure
RestartSec=3
[Install]
WantedBy=multi-user.target
LORD_UNIT
chmod 0644 "$U"
cleanup() {
  local rc=$?
  trap - ERR
  rm -f "$V"
  nginx -t && systemctl reload nginx || true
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
test "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: openclaw-admin.lordai.net' http://127.0.0.1:24201/)" = 401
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
nginx -t
systemctl reload nginx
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
