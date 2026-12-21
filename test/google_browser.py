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
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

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
        console.log(JSON.stringify({key,privateKey:privateKey.export({format:'pem',type:'pkcs8'})}));
    """]))
    preload.write_text("const original=globalThis.fetch;globalThis.fetch=(url,...args)=>"
                       "String(url)==='https://www.googleapis.com/oauth2/v3/certs'?"
                       "Promise.resolve(Response.json({keys:[" + json.dumps(keys['key']) +
                       "]})):original(url,...args);")
    app = subprocess.Popen(['node', '--import', str(preload), 'server.mjs'], env={
        **os.environ, 'APP_ORIGIN': base, 'PORT': str(port), 'DB_PATH': str(db_path),
        'HOST': '127.0.0.1', 'GOOGLE_CLIENT_ID': 'test-web', 'PLATFORM_ADMIN_ID': 'test-owner',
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

        def sign(nonce, platform):
            assert re.fullmatch(r'login_[\w-]{43}', nonce)
            token = subprocess.check_output(['node', '-e', """
              const {sign}=require('node:crypto');
              const {privateKey,nonce,azp}=JSON.parse(require('node:fs').readFileSync(0));
              const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
              const now=Math.floor(Date.now()/1000);
              const message=encode({alg:'RS256',kid:'fixture'})+'.'+encode({sub:'same-user',nonce,
                aud:'test-web',azp,iss:'https://accounts.google.com',email_verified:true,iat:now,exp:now+120});
              console.log(message+'.'+sign('RSA-SHA256',Buffer.from(message),privateKey).toString('base64url'));
            """], input=json.dumps(dict(privateKey=keys['privateKey'], nonce=nonce, azp='test-'+platform)).encode())
            return token.decode().strip()

        def visitor(platform):
            agents = {'ios': 'AgentPlatformIOS/2', 'android': 'AgentPlatformAndroid/2', 'web': 'Chrome'}
            page = browser.new_page(locale='en-US', user_agent=agents[platform],
                                    viewport={'width': 375, 'height': 812}, service_workers='block')
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.expose_function('issue', lambda nonce: sign(nonce, platform))
            if platform == 'web':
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
                page.add_init_script("""
                    async function reply(payload) {
                      const {nonce,clientId}=JSON.parse(payload);
                      if(clientId!=='test-web')throw Error('Unexpected client');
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
            google.click()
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
        print('Google login, mocked Android/iOS bridges, shared workspace, logout and admin registration switch passed.')
        browser.close()
    finally:
        app.terminate()
        app.wait()
