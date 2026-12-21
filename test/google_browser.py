"""Test the Google web and native handoffs with a local signer and real Lord sessions.

All keys, accounts and SQLite data are disposable. No access to Google is needed.
"""
import hashlib
import json
import os
import re
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

firebase = '--firebase' in sys.argv
if not firebase:
    subprocess.run([sys.executable, __file__, '--firebase'], check=True)

with tempfile.TemporaryDirectory(prefix='lord-google-') as folder, sync_playwright() as pw:
    root = Path(folder)
    with socket.socket() as bind:
        bind.bind(('127.0.0.1', 0))
        port = bind.getsockname()[1]
    base = f'http://127.0.0.1:{port}'
    db_path = root / 'auth.sqlite'
    preload = root / 'google-keys.mjs'
    keys = json.loads(subprocess.check_output(['node', '-e', """
        const {privateKey,publicKey}=require('node:crypto').generateKeyPairSync('rsa',{modulusLength:2048});
        const key={...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
        console.log(JSON.stringify({key,pem:publicKey.export({format:'pem',type:'spki'}),privateKey:privateKey.export({format:'pem',type:'pkcs8'})}));
    """]))
    preload.write_text("const original=globalThis.fetch;globalThis.fetch=(url,...args)=>"
                       "String(url)==='https://www.googleapis.com/oauth2/v3/certs'?"
                       "Promise.resolve(Response.json({keys:[" + json.dumps(keys['key']) +
                       "]})):String(url).includes('/metadata/x509/securetoken@')?"
                       "Promise.resolve(Response.json({fixture:" + json.dumps(keys['pem']) +
                       "})):original(url,...args);")
    app = subprocess.Popen(['node', '--import', str(preload), 'server.mjs'], env={
        **os.environ, 'APP_ORIGIN': base, 'PORT': str(port), 'DB_PATH': str(db_path),
        'HOST': '127.0.0.1', 'GOOGLE_CLIENT_ID': '' if firebase else 'test-web',
        'LORD_FIREBASE_GOOGLE': '1' if firebase else '0', 'PLATFORM_ADMIN_ID': 'test-owner',
        'GOOGLE_NATIVE_CLIENT_IDS': 'test-android, test-ios'})
    try:
        for _ in range(100):
            try:
                with urllib.request.urlopen(base + '/health', timeout=1):
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError('Server did not start')
        password = secrets.token_hex(12)
        hashed = hashlib.scrypt(password.encode(), salt=b'fixture', n=16384, r=8, p=1, dklen=64)
        with sqlite3.connect(db_path) as db:
            db.execute("INSERT INTO users VALUES('test-owner','owner','fixture',?)", (hashed.hex(),))
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'), args=['--no-sandbox'])
        errors = []

        with urllib.request.urlopen(base + '/api/state') as response:
            config = json.load(response)
            web_id = config['googleClientId']
            assert bool(config.get('googleFirebase')) == firebase
            assert not config['passwordSignup']

        def sign(nonce, platform):
            assert re.fullmatch(r'login_[\w-]{43}', nonce)
            token = subprocess.check_output(['node', '-e', """
              const {sign}=require('node:crypto');
              const {privateKey,nonce,azp,firebase}=JSON.parse(require('node:fs').readFileSync(0));
              const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
              const now=Math.floor(Date.now()/1000);
              const message=encode({alg:'RS256',kid:'fixture'})+'.'+encode(firebase&&azp==='test-web'?{
                sub:'firebase-uid',aud:'lord-ai-c7113',iss:'https://securetoken.google.com/lord-ai-c7113',
                iat:now,auth_time:now,exp:now+120,email_verified:true,
                firebase:{sign_in_provider:'google.com',identities:{'google.com':['same-user']}}
              }:{sub:'same-user',nonce,
                aud:firebase?process.env.TEST_WEB_ID:'test-web',azp,iss:'https://accounts.google.com',email_verified:true,iat:now,exp:now+120});
              console.log(message+'.'+sign('RSA-SHA256',Buffer.from(message),privateKey).toString('base64url'));
            """], input=json.dumps(dict(privateKey=keys['privateKey'], nonce=nonce, azp='test-'+platform, firebase=firebase)).encode(),
                env={**os.environ, 'TEST_WEB_ID': web_id})
            return token.decode().strip()

        def visitor(platform):
            agents = {'ios': 'AgentPlatformIOS/2', 'android': 'AgentPlatformAndroid/2', 'web': 'Chrome'}
            page = browser.new_page(locale='en-US', user_agent=agents[platform],
                                    viewport={'width': 375, 'height': 812}, service_workers='block')
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.expose_function('issue', lambda nonce: sign(nonce, platform))
            if platform == 'web' and firebase:
                def module(route, code):
                    route.fulfill(content_type='text/javascript', headers={'Access-Control-Allow-Origin': '*'}, body=code)
                page.route('https://www.gstatic.com/firebasejs/*/firebase-app.js', lambda route:
                           module(route, "export function initializeApp(config){return config}"))
                page.route('https://www.gstatic.com/firebasejs/*/firebase-auth.js', lambda route: module(route, """
                    export const inMemoryPersistence={},browserPopupRedirectResolver={};
                    export function initializeAuth(app,opts) {
                      if(app.projectId!=='lord-ai-c7113'||opts.persistence!==inMemoryPersistence)throw Error();
                      return {};
                    }
                    export class GoogleAuthProvider {setCustomParameters(options){this.options=options}}
                    export async function signInWithPopup(auth,provider) {
                      if(!navigator.userActivation.isActive||provider.options.prompt!=='select_account')throw Error();
                      if(!window.tried){window.tried=true;throw {code:'auth/popup-closed-by-user'}}
                      return {user:{getIdToken:()=>issue('login_'+'a'.repeat(43))}};
                    }
                    export async function signOut(){document.documentElement.dataset.signedOut='true'}
                """))
            elif platform == 'web':
                page.route('https://accounts.google.com/gsi/client', lambda route: route.fulfill(
                    content_type='text/javascript', body="""
                    window.google={accounts:{id:{
                      initialize(options){ this.options=options },
                      renderButton(parent){
                        const button=document.createElement('button');
                        button.type='button';button.textContent='Google';
                        button.onclick=async()=>this.options.callback({credential:await issue(this.options.nonce)});
                        parent.append(button);
                      }
                    }}};
                    """))
            else:
                page.on('request', lambda req: errors.append('WebView opened GIS')
                        if 'accounts.google.com' in req.url else None)
                page.add_init_script('window.expectedId='+json.dumps(web_id))
                page.add_init_script("""
                    async function reply(payload) {
                      const {nonce,clientId}=JSON.parse(payload);
                      if(clientId!==window.expectedId)throw Error('Unexpected client');
                      return JSON.stringify({nonce,credential:await issue(nonce)});
                    }
                    if(navigator.userAgent.includes('IOS'))window.webkit={messageHandlers:{LordGoogle:{postMessage:reply}}};
                    else window.LordGoogle={async postMessage(payload){
                      if(JSON.parse(payload).action==='clear'){document.documentElement.dataset.didClear='true';return}
                      this.onmessage({data:await reply(payload)});
                    }};
                """)
            page.goto(base + '/#signup')
            return page

        handle = None
        for platform in ['web', 'android', 'ios']:
            page = visitor(platform)
            google = page.locator('#googleButton button')
            expect(google).to_be_visible()
            expect(page.locator('#handle')).to_be_hidden()
            expect(page.locator('#authGo')).to_be_hidden()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            if firebase and platform == 'web':
                google.click()
                expect(google).to_be_enabled()
            google.click()
            if firebase and platform == 'web':
                expect(page.locator('html')).to_have_attribute('data-signed-out', 'true')
            expect(page.locator('#account')).to_have_text(re.compile('^@member_'))
            actual = page.locator('#account').inner_text()
            if handle is None:
                handle = actual
            assert actual == handle
            if platform == 'android':
                page.on('dialog', lambda dialog: dialog.accept())
                page.locator('#account').click()
                expect(page.locator('html')).to_have_attribute('data-did-clear', 'true')
            page.close()
        owner = visitor('web')
        owner.locator('#account').click()
        owner.locator('#handle').fill('owner')
        owner.locator('#password').fill(password)
        owner.locator('#authGo').click()
        owner.locator('#adminNav').click()
        toggle = owner.get_by_role('switch', name='Password registration')
        expect(toggle).to_have_attribute('aria-checked', 'false')
        toggle.click()
        expect(toggle).to_have_attribute('aria-checked', 'true')
        stale = visitor('web')
        expect(stale.locator('#handle')).to_be_visible()
        toggle.click()
        expect(toggle).to_have_attribute('aria-checked', 'false')
        stale.locator('#handle').fill('late.user')
        stale.locator('#password').fill(password)
        stale.locator('#authGo').click()
        expect(stale.locator('#authError')).to_contain_text('registrations are paused')
        expect(stale.locator('#handle')).to_be_hidden()
        expect(stale.locator('#googleButton button')).to_be_visible()
        with sqlite3.connect(db_path) as db:
            assert db.execute('SELECT count(*) FROM users').fetchone()[0] == 2
        assert not errors, errors
        print('Firebase' if firebase else 'Direct', 'Google login, mocked Android/iOS bridges, shared workspace, logout and admin registration switch passed.')
        browser.close()
    finally:
        app.terminate()
        app.wait()
