"""Real HTTPS app, disposable accounts, local-only GIS and Google API fixtures."""
import os
import socket
import sys
import sqlite3
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

firebase='--firebase' in sys.argv
if not firebase:
    subprocess.run([sys.executable, __file__, '--firebase'],check=True)
with tempfile.TemporaryDirectory(prefix="google-session-") as folder:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"https://127.0.0.1:{port}"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=127.0.0.1", "-keyout", "local.key", "-out", "local.crt"],
                    cwd=folder, check=True, stderr=subprocess.DEVNULL)
    preload = Path(folder) / "https.mjs"
    preload.write_text("""
      import http from 'node:http';
      import https from 'node:https';
      import {readFileSync} from 'node:fs';
      const read=file=>readFileSync(new URL(file,import.meta.url));
      http.createServer=listener=>https.createServer({key:read('local.key'),cert:read('local.crt')},listener);
      globalThis.fetch=async()=>{throw Error('network disabled')};
    """)
    db = str(Path(folder) / "temp.sqlite")
    env = dict(PATH=os.environ['PATH'], DB_PATH=db, APP_ORIGIN=origin, PORT=str(port),
               GOOGLE_CLIENT_ID="" if firebase else "test-client", LORD_FIREBASE_GOOGLE='1' if firebase else '0',
               AGENT_WORKER_MODE="external")
    server = subprocess.Popen(["node", "--import", str(preload), "server.mjs"], env=env)
    try:
        for _ in range(100):
            try:
                socket.create_connection(("127.0.0.1", port), timeout=.3).close()
                break
            except OSError:
                time.sleep(.1)
        with sqlite3.connect(db) as conn:
            conn.execute("UPDATE registration_policy SET enabled=1")
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.environ.get("CHROME_BIN", "/usr/bin/chromium"))
            page = browser.new_page(viewport={"width": 360, "height": 760}, ignore_https_errors=True)
            page.set_default_timeout(6500)
            unexpected = []
            page.on("pageerror", lambda error: unexpected.append(str(error)))
            page.add_init_script("""
              const normalTimer=window.setTimeout.bind(window);
              window.setTimeout=(fn,delay,...args)=>{
                if(delay===300000 && window.holdConsent)window.expireConsent=fn;
                return normalTimer(fn,delay,...args);
              };
            """)
            probes=[]
            def handler(route):
                r = route.request
                url = urlparse(r.url)
                if r.url.startswith(origin):
                    if 'fixture-grant' in str((r.headers, r.url, r.post_data)):
                        unexpected.append('token crossed into application')
                    return route.continue_()

                if firebase and url.hostname == 'www.gstatic.com':
                    app = "export const initializeApp=(config,name)=>({name});"
                    auth = """
                      export const inMemoryPersistence={},browserPopupRedirectResolver={};
                      export function initializeAuth(app,options){
                        if(options.persistence!==inMemoryPersistence)throw Error('persistence');
                        return {name:app.name};
                      }
                      export class GoogleAuthProvider{
                        addScope(scope){if(this.scope)throw Error('multiple scopes');this.scope=scope}
                        setCustomParameters(params){this.params=params}
                        static credentialFromResult(result){return result.credential}
                      }
                      export async function signInWithPopup(auth,provider){
                        window.lastPrompt=provider.params.prompt;
                        if(auth.name!=='lord-read'||auth.busy||
                          provider.params.include_granted_scopes!=='false'||!provider.scope.endsWith('.readonly'))throw Error('consent');
                        if(window.holdConsent)await new Promise(resolve=>{window.finishConsent=resolve});
                        auth.busy=true;
                        return {credential:{accessToken:'fixture-grant'}};
                      }
                      export async function signOut(auth){auth.busy=false}
                    """
                    return route.fulfill(content_type="text/javascript",headers={'Access-Control-Allow-Origin':'*'},
                                         body=app if url.path.endswith('/firebase-app.js') else auth)
                if not firebase and url.hostname == 'accounts.google.com':
                    return route.fulfill(content_type='text/javascript', body="""
                      window.google={accounts:{id:{initialize(){},renderButton(){}},oauth2:{
                        initTokenClient(opts){
                          if(opts.include_granted_scopes!==false||opts.client_id!=='test-client')throw Error('consent');
                          return {requestAccessToken(){
                            window.lastPrompt=opts.prompt;
                            const finish=()=>opts.callback({scope:window.testGrant||('openid '+opts.scope+' email'),access_token:'fixture-grant',expires_in:3500});
                            if(window.holdConsent)window.finishConsent=finish;
                            else finish();
                          }};
                        }
                      }}};
                    """)
                if url.hostname in ['gmail.googleapis.com', 'www.googleapis.com', 'analyticsdata.googleapis.com', 'admanager.googleapis.com']:
                    headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization,content-type',
                             'Access-Control-Allow-Methods':'GET,POST,OPTIONS'}
                    if r.method=='OPTIONS':
                        return route.fulfill(status=204,headers=headers)
                    if r.headers.get('authorization')!='Bearer fixture-grant':
                        unexpected.append('wrong authorization header')
                    if url.path.endswith(('/profile','/about')):
                        probes.append((url.path,url.query))
                        if sum(path==url.path for path,_ in probes)==1:
                            return route.fulfill(status=403,headers=headers,json={'error':{'details':[{'reason':'ACCESS_TOKEN_SCOPE_INSUFFICIENT'}]}})
                        return route.fulfill(headers=headers,json=({'messagesTotal':0} if url.path.endswith('/profile') else {'kind':'drive#about'}))
                    if 'disabled-fixture' in url.query:
                        return route.fulfill(status=403,headers=headers,json={'error':{'details':[{'reason':'SERVICE_DISABLED'}],'message':'private error'}})
                    data = {'items':[{'summary':'Appointment'}]}
                    if url.path.endswith('messages'):
                        data={'messages':[{'id':'abc'}]}
                    elif url.path.endswith('/abc'):
                        data={'payload':{'headers':[{'name':'Subject','value':'Brief'}],'mimeType':'text/plain','body':{'data':'UmVhZHk'}}}
                    elif url.path.endswith('/files'):
                        data={'files':[{'name':'Notes','id':'file_a'}]}
                    elif url.path.endswith('/file_a'):
                        data={'mimeType':'application/vnd.google-apps.'+('spreadsheet' if provider=='sheets' else 'document')}
                    elif url.path.endswith('/export'):
                        return route.fulfill(body='Example text',headers=headers)
                    elif url.path.endswith('/networks'):
                        data={'networks':[{'displayName':'Publisher'}]}
                    elif url.path.endswith(':runReport'):
                        data={'rows':[{'dimensionValues':[{'value':'20261227'}],'metricValues':[{'value':'42'}]}]}
                    return route.fulfill(json=data,headers=headers)
                unexpected.append(url.hostname)
                route.abort()
            page.route("**/*",handler)
            page.goto(origin + '/#signup')
            page.locator('#handle').fill("session_check")
            page.locator('#password').fill("test-password-only")
            page.locator('#authGo').click()
            expect(page.locator("#desk")).to_be_visible()
            page.locator("#openStudio").click()
            page.get_by_role('button',name='Connections',exact=True).click()
            for provider, mark in [('gmail','Ready'),('drive','Example text'),('docs','Example text'),('sheets','Example text'),('calendar','Appointment'),('analytics','20261227'),('admanager','Publisher')]:
                card = page.locator('[data-connection="'+provider+'"]')
                card.locator('summary').click()
                grant=card.get_by_text('Temporary Google access',exact=True)
                expect(card.locator('[role=status]')).to_be_empty()
                if provider=='gmail':
                    page.evaluate('window.holdConsent=true')
                    for step in ('timeout','cancel'):
                        grant.click()
                        page.wait_for_function('typeof window.finishConsent==="function"')
                        stop=card.get_by_text('Stop waiting for Google',exact=True)
                        expect(stop).to_be_visible()
                        if step=='timeout':
                            page.evaluate('window.expireConsent()')
                            expect(card.locator('[role=status]')).to_contain_text('timed out')
                        else:
                            stop.click()
                        expect(grant).to_be_visible()
                        expect(grant).to_be_enabled()
                        page.evaluate('async()=>{window.finishConsent(); delete window.finishConsent; await new Promise(r=>setTimeout(r,0))}')
                        expect(card.get_by_text('Read and preview',exact=True)).to_be_hidden()
                        expect(stop).to_be_hidden()
                    page.evaluate('window.holdConsent=false')
                    assert not probes
                if provider in ('gmail','drive'):
                    if provider=='drive' and not firebase:
                        count=len(probes)
                        page.evaluate("window.testGrant='openid email'")
                        grant.click()
                        expect(card.locator('[role=status]')).to_contain_text('Read permission is missing')
                        assert len(probes)==count
                        page.evaluate("window.testGrant='https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive'")
                        card.get_by_text('Review read permission with Google',exact=True).click()
                        expect(card.locator('[role=status]')).to_contain_text('Access was not granted')
                        assert len(probes)==count
                        page.evaluate('delete window.testGrant')
                    grant.click()
                    expect(card.locator('[role=status]')).to_contain_text('Read permission is missing')
                    assert page.evaluate('window.lastPrompt')=='select_account'
                    expect(card.get_by_text('Read and preview',exact=True)).to_be_hidden()
                    card.get_by_text('Review read permission with Google',exact=True).click()
                    expect(card.locator('[role=status]')).to_contain_text('Read access verified')
                    assert page.evaluate('window.lastPrompt')=='select_account consent'
                if provider=='gmail':
                    card.get_by_label('Search mail').fill('disabled-fixture')
                    card.get_by_text('Read and preview',exact=True).click()
                    expect(card.locator('[role=status]')).to_contain_text('API is disabled')
                    expect(card).not_to_contain_text('private error')
                    expect(grant).to_be_enabled()
                if provider!='drive':
                    grant.click()
                if provider in ['gmail','drive','docs','sheets']:
                    expect(card.locator('[role=status]')).to_contain_text('Read access verified')
                else:
                    expect(card.locator('[role=status]')).to_contain_text('Read to verify')
                if provider=='analytics':
                    card.get_by_label('GA4 property ID').fill('1234')
                card.get_by_text('Read and preview',exact=True).click()
                if provider in ['gmail','drive','docs','sheets']:
                    card.get_by_text('Brief' if provider=='gmail' else 'Notes',exact=True).click()
                expect(card.locator('pre')).to_contain_text(mark)
                card.get_by_text('End access',exact=True).click()
                expect(grant).to_be_visible()
                expect(card.locator("pre")).to_have_count(0)
            assert not unexpected, unexpected
            assert probes==[('/gmail/v1/users/me/profile','fields=messagesTotal')]*3+[('/drive/v3/about','fields=kind')]*4,probes
            with sqlite3.connect(db) as conn:
                assert conn.execute("SELECT count(*) FROM work_accounts").fetchone()[0]==0
            print('Firebase' if firebase else 'Direct','PASS temporary Google auth, consent isolation, API previews, session cleanup')
            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
