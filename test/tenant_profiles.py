"""Local acceptance experiment only. Real Lord app and worker. Fake browser adapter, same-origin test site with inert session markers. No externally accessible targets."""
import shutil
import os, socket, tempfile, threading, json, secrets, time, subprocess, sqlite3, uuid, queue
from contextlib import ExitStack
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from urllib.request import build_opener,HTTPCookieProcessor,ProxyHandler,Request
from urllib.error import URLError
from playwright.sync_api import sync_playwright
from http.cookies import SimpleCookie
Q = queue.Queue()
class LocalHandler(BaseHTTPRequestHandler):
 def log_message(self,*args): pass
 def send(self,text,kind="text/plain",marker=None):
  data=text.encode()
  self.send_response(200)
  self.send_header("Content-Type",kind+"; charset=utf-8")
  self.send_header("Cache-Control","no-store")
  if marker is not None:self.send_header('Set-Cookie',f'example={marker}; Path=/; HttpOnly; SameSite=Strict; Max-Age={0 if not marker else 3600}')
  self.send_header("Content-Length",str(len(data)))
  self.end_headers()
  self.wfile.write(data)
class MockAdapter(LocalHandler):
 def do_POST(self):
  assert self.path=='/run'
  job=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  assert 'cookie' not in job and 'profile' not in job
  Q.put(job)
  self.send(json.dumps({'workspaceId':job['workspaceId'],'taskId':job['taskId'],'result':'local routing fixture'}),'application/json')
class Site(LocalHandler):
 def do_GET(self):
  jar=SimpleCookie(self.headers.get('Cookie',''))
  current=jar['example'].value if 'example' in jar else 'guest'
  assert current in ['guest','alpha','beta']
  if self.path=='/status':
   return self.send(current)
  if self.path=='/download':
   self.send_response(200)
   self.send_header('Content-Disposition','attachment; filename="owner.txt"')
   self.end_headers()
   self.wfile.write(current.encode())
   return
  if self.path in ['/alpha','/beta','/clear','/inspect']:
   op=self.path[1:]
   marker=None if op=='inspect' else '' if op=='clear' else op
   self.send('''<!doctype html><title>Local integration fixture</title><output id="result"></output>
<script>
(async () => {
 const op = location.pathname.slice(1);
 const db=await new Promise((ok,bad)=>{const r=indexedDB.open('sample',1);r.onupgradeneeded=()=>r.result.createObjectStore('rows');r.onsuccess=()=>ok(r.result);r.onerror=bad});
 const cache=await caches.open('demo');
 if(op!=='inspect'){
  const tx=db.transaction('rows','readwrite');
  const store=tx.objectStore('rows');
  if(op==='clear') {localStorage.clear();store.clear()} else {localStorage.setItem('active',op);store.put(op,'active')}
  await new Promise((ok,bad)=>{tx.oncomplete=ok;tx.onerror=bad});
  if(op==='clear')await cache.delete('/item');else await cache.put('/item',new Response(op))
 }
 const indexed=await new Promise((ok,bad)=>{const r=db.transaction('rows').objectStore('rows').get('active');r.onsuccess=()=>ok(r.result);r.onerror=bad});
 const hit=await cache.match('/item');
 const who=await (await fetch('/status')).text();
 document.getElementById('result').textContent=[who,localStorage.getItem('active')||'guest',indexed||'guest',hit?await hit.text():'guest'].join(',');
 db.close();
})();
</script>''','text/html',marker)
  else:self.send('')
with ExitStack() as stack:
 tmp=Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='qa-local-browser-')))
 def httpd(handler):
  srv=stack.enter_context(ThreadingHTTPServer(('127.0.0.1',0),handler))
  threading.Thread(target=srv.serve_forever,daemon=True).start()
  stack.callback(srv.shutdown)
  return 'http://127.0.0.1:'+str(srv.server_port)
 site=httpd(Site)
 broker=httpd(MockAdapter)
 with socket.socket() as s:
  s.bind(('127.0.0.1',0));port=s.getsockname()[1]
 url='http://127.0.0.1:'+str(port)
 clients=[build_opener(ProxyHandler({}),HTTPCookieProcessor()) for _ in range(3)]
 conf={'PATH':os.environ['PATH'],'AGENT_WORKER_MODE':'external','AGENT_BROKER_URL':broker+'/run','AGENT_BROKER_KEY':secrets.token_hex(32),'DB_PATH':str(tmp/'workspace.sqlite'),'PORT':str(port),'APP_ORIGIN':url,'HOST':'127.0.0.1'}
 def start(script):
  p=subprocess.Popen(['node',script],env=conf)
  stack.callback(p.wait,10);stack.callback(p.terminate)
 def api(i,path,data=None):
  r=Request(url+path,headers={'Origin':url,'Content-Type':'application/json'},data=None if data is None else json.dumps(data).encode())
  return json.load(clients[i].open(r,timeout=5))
 start('server.mjs')
 for _ in range(100):
  try:
   if api(0,'/health'):break
  except URLError:time.sleep(.05)
 start('lib/agent-worker.mjs')
 pool=stack.enter_context(ThreadPoolExecutor(3))
 def add(i):
  api(i,'/api/register',{'handle':'fixture_'+str(i),'password':secrets.token_hex(16)})
 list(pool.map(add,range(3)))
 def dispatch(indices):
  rid=str(uuid.uuid4())
  def launch(i):return api(i,'/api/work',{'mode':'agent','title':'local test fixture','run':True,'requestId':rid})['id']
  ids=list(pool.map(launch,indices))
  records=[Q.get(timeout=10) for _ in ids]
  with sqlite3.connect(conf['DB_PATH']) as db:
   owners={r['taskId']:r['workspaceId'] for r in records}
   for i,tid in zip(indices,ids):
    assert owners[tid]==db.execute('SELECT id FROM users WHERE handle=?',('fixture_'+str(i),)).fetchone()[0]
  return [str(uuid.UUID(owners[tid])) for tid in ids]
 a,b=dispatch([0,1])
 assert a!=b
 print('PASS distinct workspace IDs from actual app worker, identical task inputs.',flush=True)
 pw=stack.enter_context(sync_playwright())
 active={}
 def open_profile(owner):
  assert owner not in active
  root=tmp/owner
  root.mkdir(exist_ok=True,mode=0o700)
  ctx=pw.chromium.launch_persistent_context(user_data_dir=str(root/'profile'),executable_path=os.environ.get('CHROME_BIN'),headless=True,downloads_path=str(root/'downloads'),args=['--disable-background-networking','--no-sandbox'])
  ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(site+'/') else r.abort())
  active[owner]=ctx
  return ctx.pages[0]
 def close_profile(owner):
  active.pop(owner).close()
 def verify(page,operation,expected):
  page.goto(site+'/'+operation)
  result=page.locator('#result:not(:empty)').inner_text(timeout=3500)
  assert result==','.join([expected]*4),(operation,result)
 p=open_profile(a);q=open_profile(b)
 verify(p,'alpha','alpha')
 verify(q,'inspect','guest')
 verify(q,'beta','beta')
 verify(p,'inspect','alpha')
 verify(q,'inspect','beta')
 print('PASS two real Chromium profiles open at once on the local test origin. Synthetic HttpOnly sessions, LocalStorage, IndexedDB, Cache Storage stayed separate.',flush=True)
 for page,owner,expected in [(p,a,'alpha'),(q,b,'beta')]:
  with page.expect_download() as dl:
   page.evaluate("() => {const link=document.createElement('a');link.href='/download';link.download='owner.txt';link.click()}")
  item=dl.value
  target=tmp/owner/'downloads'/item.suggested_filename
  item.save_as(target)
  assert target.read_text()==expected
 close_profile(a);close_profile(b)
 assert (tmp/a/'downloads'/'owner.txt').read_text()=='alpha'
 assert (tmp/b/'downloads'/'owner.txt').read_text()=='beta'
 assert dispatch([1,0])==[b,a]
 q=open_profile(b);p=open_profile(a)
 verify(q,'inspect','beta');verify(p,'inspect','alpha')
 print('PASS browser restart, reversed job order, histories restored only in the designated profile.',flush=True)
 close_profile(a)
 shutil.rmtree(tmp/a/'profile')
 p=open_profile(a)
 verify(p,'inspect','guest');verify(q,'inspect','beta')
 assert (tmp/a/'downloads'/'owner.txt').read_text()=='alpha'
 print('PASS owner-scoped full profile deletion and independent same-name downloads.')
 close_profile(a);close_profile(b)
 c,=dispatch([2])
 assert c not in (a,b)
 r=open_profile(c);verify(r,'inspect','guest');close_profile(c)
 for owner,who in [(a,'guest'),(b,'beta')]:
  page=open_profile(owner);verify(page,'inspect',who);close_profile(owner)
 print('PASS profile reset for A preserved B. New C received no previous state. Persistence across second restart confirmed.',flush=True)
 print('Scope: prototype only. No real sign-in, external browsing, secret, OpenClaw browser, host isolation or viewer connected.')
