"""Exercise operator controls against the disposable workflow database."""
from hashlib import scrypt
from time import time
import os
from pathlib import Path
import re
import secrets
import sqlite3

from playwright.sync_api import expect, sync_playwright
from ads_browser import exercise_ads, exercise_delivery

origin = 'http://127.0.0.1:4173'
db_path = Path(os.environ['RUNNER_TEMP']) / 'ux.sqlite'
owner = 'owner_' + secrets.token_hex(4)
member = 'member_' + secrets.token_hex(4)
password = secrets.token_urlsafe(24)
salt = secrets.token_hex(16)
hashed = scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64)
with sqlite3.connect(db_path) as db:
    db.execute('INSERT INTO users(id,handle,salt,hash) VALUES(?,?,?,?)',
               ('browser-test-owner', owner, salt, hashed.hex()))

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ['CHROME_BIN'], args=['--no-sandbox'])
    page = browser.new_page(locale='en-US')
    user = p.request.new_context(base_url=origin, extra_http_headers={'Origin': origin})
    assert user.post('/api/register', data={'handle': member, 'password': password}).ok
    assert user.get('/api/admin').status == 403
    assert user.get('/api/admin/operations').status == 403
    assert user.post('/api/admin/capacity-test', data={}).status == 403
    for endpoint in ('/api/admin/alerts', '/api/admin/ads'):
        assert user.get(endpoint).status == 403
        assert user.post(endpoint, data={}).status == 403
    assert user.post('/api/admin/operations', data={'paused': True, 'parallel': 1, 'version': 0}).status == 403
    page.goto(origin)
    page.locator('#account').click()
    page.locator('#handle').fill(owner)
    page.locator('#password').fill(password)
    page.locator('#authGo').click()
    page.locator('#adminNav').click()
    section = page.locator('#center')

    expect(section.get_by_role('heading', name='Overview', exact=True)).to_be_visible()
    expect(section.get_by_text('Account distribution', exact=False)).to_be_visible()
    expect(section.get_by_text('Isolated accounts')).to_be_visible()
    page.screenshot(path='artifacts/admin-overview.png', full_page=True)
    page.set_viewport_size({'width': 360, 'height': 800})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    section.get_by_role('button', name='Reports', exact=True).click()
    expect(section.get_by_text('No open reports.')).to_be_visible()
    visitor=browser.new_page(viewport={'width':360,'height':740},locale='en-US')
    # Store reviewers can read both notices without credentials or scripts.
    policy=browser.new_page(viewport={'width':320,'height':720}, java_script_enabled=False)
    assert policy.goto(origin+'/privacy.html').status==200
    expect(policy.locator('h1')).to_have_text('Privacy Policy')
    expect(policy.locator('.shortcuts a[href*="delete-account"]')).to_be_visible()
    assert policy.evaluate('document.documentElement.scrollWidth <= innerWidth')
    policy.locator('.lang').click()
    expect(policy.locator('h1')).to_have_text('سياسة الخصوصية')
    expect(policy.locator('html')).to_have_attribute('dir','rtl')
    assert policy.evaluate('document.documentElement.scrollWidth <= innerWidth')
    policy.close()
    visitor.goto(origin+'/')
    expect(visitor.locator('#privacyLink')).to_have_attribute('href','/privacy.html')
    visitor.goto(origin+'/delete-account.html?lang=ar')
    expect(visitor.locator('#signIn')).to_be_visible()
    expect(visitor.get_by_text('memoapps2027@gmail.com', exact=True)).to_be_visible()
    expect(visitor.locator('#lostAccess')).to_contain_text('كلمة السر')
    visitor.locator('#switchLanguage').click()
    expect(visitor.locator('#lostAccess')).to_contain_text('Never send passwords')
    visitor.locator('#switchLanguage').click()
    expect(visitor.locator('#deletion')).not_to_be_visible()
    expect(visitor.locator('html')).to_have_attribute('dir','rtl')
    assert visitor.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert user.get('/api/admin/user-requests').status==403
    visitor.context.add_cookies(user.storage_state()['cookies'])
    visitor.goto(origin+'/')
    expect(visitor.locator('#privacyLink')).to_be_visible()
    visitor.locator('#deletionLink').click()
    expect(visitor.locator('#deletion')).to_be_visible()
    visitor.locator('#confirmHandle').fill(owner)
    expect(visitor.locator('#send')).to_be_disabled()
    visitor.locator('#confirmHandle').fill(member)
    visitor.locator('#send').click()
    expect(visitor.locator('#noticeText')).to_contain_text('Deletion requested')
    section.get_by_role('button',name='Reports',exact=True).click()
    section.get_by_role('button',name='Start review').click()
    expect(section.get_by_text('Under review',exact=True)).to_be_visible()
    visitor.reload()
    expect(visitor.locator('#noticeText')).to_contain_text('under review')
    visitor.close()
    flag_id=secrets.token_hex(16)
    with sqlite3.connect(db_path) as db:
        member_id=db.execute('SELECT id FROM users WHERE handle=?',(member,)).fetchone()[0]
        db.execute("INSERT INTO work VALUES(?,?,'reply','not shared','example <b>reply</b>',1)",(flag_id,member_id))
    assert user.post('/api/answer-report',data={'id':flag_id}).ok
    section.get_by_role('button',name='Reports',exact=True).click()
    section.get_by_role('button',name='View answer').click()
    expect(section.locator('.report-review')).to_have_text('example <b>reply</b>')
    expect(section.locator('.report-review b')).to_have_count(0)
    expect(section.get_by_text('not shared',exact=True)).to_have_count(0)
    page.once('dialog',lambda d:d.accept())
    section.get_by_role('button',name='Mark reviewed').click()
    expect(section.get_by_role('button',name='Mark reviewed')).to_have_count(0)
    expect(section.get_by_text('Under review',exact=True)).to_be_visible()
    section.get_by_role('button', name='Overview', exact=True).click()
    section.get_by_label('Search username').fill('@' + member.upper())
    section.get_by_role('button', name='Search', exact=True).click()
    row = section.locator('details').filter(has_text='@' + member)
    expect(row).to_have_attribute('open', '')
    expect(row.get_by_text('Plan limits', exact=True)).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    row.get_by_role('spinbutton', name='Chats per day', exact=True).fill('13')
    with page.expect_response(lambda r: r.url.endswith('/api/admin/quota') and r.request.method == 'POST') as saved:
        row.get_by_role('button', name='Save quota only').click()
    assert saved.value.ok
    assert user.get('/api/state').json()['user']['membership']['chat'] == 13

    page.set_viewport_size({'width': 390, 'height': 844})
    section.get_by_role('button', name='Operations', exact=True).click()
    expect(section.get_by_text('Runtime telemetry unavailable.')).to_be_visible()
    expect(section.get_by_role('heading', name='Concurrency per account')).to_be_visible()
    expect(section.get_by_text('Business',exact=True)).to_be_visible()
    expect(section.get_by_text('Each account runs one task',exact=False)).to_have_count(0)
    limit = section.get_by_label('Optional concurrent task ceiling')
    limit.fill('1')
    with page.expect_response(lambda r: r.url.endswith('/api/admin/operations') and r.request.method == 'POST') as saved:
        section.get_by_role('button', name='Save ceiling').click()
    assert saved.value.ok
    expect(limit).to_have_value('1')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path='artifacts/admin-operations.png', full_page=True)
    # Check both measurements on a narrow screen, including the shared lock.
    submitted=[]
    def compare_boots(route):
        submitted.append(route.request.post_data_json)
        route.fulfill(json={'ok':True})
    def comparison_status(route):
        data=route.fetch().json()
        data['schedule']['status']='ready'
        data['runtime']={'shared':True,'agents':0,'starting':0,'availableMiB':5800,'privateSessions':0,
            'canStartAgent':True,'canStartPrivate':True,'diagnostic':{'state':'idle','boots':[],'next':0,
            'comparison':{'state':'starting' if submitted else 'passed','started':data['now'],
            'boots':[18000] if submitted else [20000,15900,16100,20000]}}}
        route.fulfill(json=data)
    page.route('**/api/admin/operations',comparison_status)
    page.route('**/api/admin/capacity-test',compare_boots)
    section.get_by_role('button', name='Refresh', exact=True).click()
    expect(section.get_by_text('16.00 s',exact=True)).to_be_visible()
    expect(section.get_by_text('-4.00 s',exact=True)).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    comparison = section.get_by_role('button',name='Compare startup times')
    comparison.click()
    expect(comparison).to_be_disabled()
    expect(section.get_by_role('button',name='Run capacity test')).to_be_disabled()
    assert submitted==[{'compareBoots':True}]
    page.unroute('**/api/admin/operations',comparison_status)
    page.unroute('**/api/admin/capacity-test',compare_boots)
    section.get_by_role('button', name='Alerts', exact=True).click()
    threshold = section.get_by_label('Queue wait (seconds)')
    expect(threshold).to_be_visible()
    threshold.fill('120')
    with page.expect_response(lambda r: r.url.endswith('/api/admin/alerts') and r.request.method == 'POST') as alert:
        section.get_by_role('button', name='Save thresholds', exact=True).click()
    assert alert.value.ok and alert.value.json()['policy']['waitSeconds'] == 120
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path='artifacts/admin-alerts.png', full_page=True)
    with sqlite3.connect(db_path) as db:
        db.executemany('INSERT INTO ai_ledger VALUES(?,?,?,?,?,?,?,?,?,?)',[
            ('cost-fixture-missing', 'browser-test-owner', 'starter', 'chat', 'Fixture', 'unpriced-fixture', 25, 8, None, int(time()*1000)),
            ('cost-fixture-free', 'browser-test-owner', 'starter', 'agent', 'Fixture', 'free-fixture', 25, 8, 0, int(time()*1000))
        ])
    section.get_by_role('button', name='AI & costs', exact=True).click()
    assert user.post('/api/admin/runtime', data={'action':'list'}).status == 403
    section.get_by_text('Runtime policy by plan',exact=True).click()
    runtime=section.locator('details').filter(has_text='Runtime policy by plan').last
    slots=runtime.get_by_label('Concurrent jobs',exact=True)
    old_slots=slots.input_value()
    slots.fill('5')
    runtime.get_by_text('Save plan policy').click()
    expect(runtime.get_by_text('Changes saved',exact=True)).to_be_visible()
    expect(slots).to_have_value('5')
    runtime.get_by_text('Prior versions',exact=True).click()
    runtime.get_by_text('Preview revision 0',exact=True).click()
    expect(slots).to_have_value(old_slots)
    expect(runtime.get_by_text('Concurrent jobs from 5 to '+old_slots,exact=True)).to_be_visible()
    expect(runtime.get_by_text('Current revision 1',exact=True)).to_be_visible()
    with page.expect_response(lambda r: r.url.endswith('/api/admin/runtime')) as write_policy:
        runtime.get_by_text('Save plan policy').click()
    assert write_policy.value.ok
    section.get_by_text('Runtime policy by plan',exact=True).click()
    expect(section.get_by_text('Partial margin', exact=False).first).to_be_visible()
    expect(section.locator('.ai-stats > div').filter(has_text='Partial margin').first.locator('strong')).to_have_text('Pending')
    expect(section.get_by_text('Routes with unknown cost', exact=True)).to_be_visible()
    expect(section.get_by_text('Fixture · unpriced-fixture · 1 unpriced · Route not listed in current settings', exact=True)).to_be_visible()
    section.get_by_text('Usage breakdown', exact=True).click()
    expect(section.get_by_text(re.compile(r'unpriced-fixture.*Cost unknown'))).to_be_visible()
    expect(section.get_by_text(re.compile(r'free-fixture.*\$0\.00'))).to_be_visible()
    assert user.get('/api/admin/ai').status == 403
    for endpoint in ('/api/admin/quality','/api/admin/finance'):
        assert user.get(endpoint).status == 403
        assert user.post(endpoint,data={}).status == 403
    for endpoint in ('/api/admin/ai/benchmark','/api/admin/simulate'):
        assert user.post(endpoint,data={}).status == 403
    section.get_by_text('Operations & quality',exact=True).click()
    panel=section.locator('details.ops-center')
    expect(panel.get_by_text('Peak concurrent users',exact=False)).to_be_visible()
    # The real admin endpoint must round-trip each section independently.
    for tab, key, value in [('Capacity', 'headroomMiB', '256'), ('Model health', 'rejections', '3'),
                            ('Abuse protection', 'duplicates', '6')]:
        panel.get_by_role('button', name=tab, exact=True).click()
        editor = panel.get_by_text('Adjust settings', exact=True)
        editor.click()
        control = panel.locator('input[name="' + key + '"]')
        initial = control.input_value()
        assert initial != value
        control.fill(value)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), tab
        for button, expected in [('Save settings', value), ('Reset section', initial)]:
            page.once('dialog', lambda d: d.accept())
            with page.expect_response(lambda r: r.url.endswith('/api/admin/quality') and r.request.method == 'GET') as fresh:
                with page.expect_response(lambda r: r.url.endswith('/api/admin/quality') and r.request.method == 'POST') as saved:
                    panel.get_by_role('button', name=button, exact=True).click()
            assert saved.value.ok and fresh.value.ok
            expect(control).to_be_hidden()
            editor.click()
            expect(control).to_have_value(expected)
        expect(panel.get_by_role('button', name='Reset section', exact=True)).to_be_disabled()
    for tab in ['Model health','Routing simulator','Abuse protection','Failure analysis','User satisfaction','Change log','Feature flags']:
        panel.get_by_role('button',name=tab,exact=True).click()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), tab
    panel.get_by_label('Rollout plan').select_option('Starter')
    panel.get_by_label('Feature',exact=True).select_option('coding')
    panel.get_by_label('Optional handle').fill(member)
    panel.get_by_label('Rollout %').fill('0')
    for button in ('Apply rollout','Reset rule'):
        page.once('dialog',lambda d:d.accept())
        with page.expect_response(lambda r:r.url.endswith('/api/admin/quality') and r.request.method=='POST') as saved:
            panel.get_by_role('button',name=button,exact=True).click()
        assert saved.value.ok
    expect(panel.get_by_role('button',name='Reset rule',exact=True)).to_have_count(0)
    section.get_by_text('Operations & quality',exact=True).click()
    assert user.post('/api/admin/ai',data={'action':'provider','name':'nope','enabled':True,'version':0}).status==403
    assert user.post('/api/chat',data={'model':'forbidden','title':'test'}).status==403
    assert user.get('/api/admin/engine').status == 403
    assert user.get('/api/admin/github-setup').status == 403
    assert user.get('/api/admin/github-setup/return').status == 403
    assert user.post('/api/admin/engine/catalog',data={'action':'catalog'}).status == 403
    assert user.post('/api/admin/engine/inspect',data={'action':'inspect'}).status == 403
    assert user.post('/api/admin/engine/diagnostics',data={'action':'diagnostics'}).status == 403
    # Render the shipped controls using a synthetic gateway on this web-only runner.
    # The separate tenant workflow calls the actual pinned engine.
    def native_caps(route):
        reply=route.fetch()
        assert reply.ok
        route.fulfill(response=reply,json={**reply.json(),'enabled':True})
    page.route('**/api/admin/engine',native_caps)
    page.route('**/api/admin/engine/catalog',lambda route:route.fulfill(json={
        'version':1,'reported':'f'*145+'7','checkedAt':1700000000000,'engineVersion':'2026.12.6'}))
    section.get_by_text('OpenClaw and agent permissions',exact=True).click()
    expect(section.get_by_role('button',name='Save permissions')).to_be_enabled()
    # Exercise the real admin gate and a phone-sized rendering of the production
    # form. Intercept every request before navigation. Never create a GitHub App.
    setup_link=section.locator('a[href="/api/admin/github-setup"]')
    expect(setup_link).to_be_visible()
    setup_page=page.request.get(origin+'/api/admin/github-setup')
    assert setup_page.ok and setup_page.headers['cache-control']=='no-store'
    assert 'form-action https://github.com' in setup_page.headers['content-security-policy']
    import json, subprocess
    from urllib.parse import parse_qs, urlsplit
    html=subprocess.check_output(['node','--input-type=module','-e',"""
        import {githubSetup} from './lib/github-setup.mjs';
        import {DatabaseSync} from 'node:sqlite';
        const env={LORD_CONNECTION_KEY:'x'.repeat(48)};
        console.log(githubSetup(new DatabaseSync(':memory:'),{origin:'https://lordai.net',env}).start('example'));
    """],text=True)
    phone=browser.new_page(viewport={'width':375,'height':780},service_workers='block')
    def intercept_registration(route):
        if route.request.url=='https://lordai.net/api/admin/github-setup':
            route.fulfill(status=200,content_type='text/html; charset=utf-8',body=html,
                          headers={'Content-Security-Policy':setup_page.headers['content-security-policy']})
        else:
            route.fulfill(status=200,content_type='text/plain',body='Simulated GitHub')
    phone.route('**/*',intercept_registration)
    phone.goto('https://lordai.net/api/admin/github-setup')
    for width in (320,375,430):
        phone.set_viewport_size({'width':width,'height':780})
        assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth')
        expect(phone.get_by_role('button')).to_be_visible()
        if width==375:
            phone.screenshot(path='artifacts/github-mobile.png')
    with phone.expect_request('https://github.com/**',timeout=5000) as registration_request:
        phone.get_by_role('button').click()
    sent=registration_request.value
    assert sent.method=='POST' and urlsplit(sent.url).path=='/settings/apps/new'
    assert len(parse_qs(urlsplit(sent.url).query)['state'][0])==64
    assert json.loads(parse_qs(sent.post_data)['manifest'][0])['default_permissions']=={'contents':'write','pull_requests':'write','metadata':'read'}
    phone.close()
    expect(section.locator('.engine-rules input')).to_have_count(19)
    for feature in ['Multi-source search','Specialist teams','Run approved skills','Resume and redirect','Google Drive','Gmail','GitHub','Channels and devices','Additional app connections']:
        expect(section.locator('.engine-rules').get_by_role('checkbox',name=feature,exact=True)).to_be_checked()
    page.route('**/api/admin/engine/diagnostics',lambda route:route.fulfill(json={
        'version':1,'checkedAt':1700000000000,'metrics':{'coreReady':True,'healthy':True,'uptimeMs':3800000,'mainQueued':0}}))
    section.get_by_text('My gateway performance and backups',exact=True).click()
    section.get_by_role('button',name='Check performance').click()
    expect(section.locator('.engine-result .ai-stats > div').filter(has_text='Core ready').locator('strong')).to_have_text('Yes')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    section.get_by_text('My gateway performance and backups',exact=True).click()
    section.get_by_text('OpenClaw method catalog',exact=True).click()
    section.get_by_role('button',name='Check my gateway methods').click()
    expect(section.get_by_text('Matching methods 583',exact=True)).to_be_visible()
    section.get_by_label('Search methods').fill('sessions.describe')
    expect(section.get_by_text('sessions.describe',exact=True)).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path='artifacts/admin-engine.png')
    section.get_by_text('OpenClaw and agent permissions',exact=True).click()
    # The disposable server starts with no routes. Exercise authenticated writes only here.
    def save_ai(form):
        page.once('dialog',lambda d:d.accept())
        with page.expect_response(lambda r: '/api/admin/ai?' in r.url and r.request.method=='GET') as updated:
            form.get_by_role('button',name='Save',exact=True).click()
        return updated.value.json()
    section.get_by_text('Models and USD per million tokens',exact=True).click()
    new_model=section.locator('form').filter(has=page.get_by_label('New route',exact=True))
    new_model.get_by_label('New route',exact=True).fill('ui-test-model')
    new_model.get_by_label('Enabled',exact=True).check()
    new_model.get_by_label('Input',exact=True).fill('0.55')
    new_model.get_by_label('Cached input',exact=True).fill('0.0025')
    assert any(m['route']=='ui-test-model' and m['input']==55 and m['cached']==0.25 for m in save_ai(new_model)['models'])
    section.get_by_text('Account permissions',exact=True).click()
    permissions=section.locator('.ai-box form').filter(has=page.get_by_label('Username',exact=True))
    permissions.get_by_label('Username',exact=True).fill(member)
    permissions.get_by_label('Permission',exact=True).select_option('deny')
    assert any(o['handle']==member and not o['enabled'] for o in save_ai(permissions)['overrides'])
    assert 'ui-test-model' not in user.get('/api/state').text()
    expect(section.get_by_text('Account permissions',exact=True)).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    section.get_by_role('button', name='Plans', exact=True).click()
    expect(section.get_by_text('Subscriptions and collections',exact=True)).to_be_visible()
    expect(section.get_by_text('External billing adapter is disabled.',exact=True)).to_be_visible()
    starter = section.locator('.panel').filter(has_text='Starter')
    expect(starter.get_by_label('Monthly price (USD)')).to_be_disabled()
    expect(starter.get_by_label('Chat cycle')).to_be_disabled()
    plus = section.locator('.panel').filter(has_text='Plus')
    plus.get_by_label('Chat cycle').select_option('month')
    plus.get_by_label('Optional daily task limit').fill('4')
    plus.get_by_label('Max tokens per chat reply').fill('2048')
    with page.expect_response(lambda r: r.url.endswith('/api/admin/plan') and r.request.method == 'POST') as plan:
        plus.get_by_role('button', name='Save', exact=True).click()
    assert plan.value.ok
    catalog = user.get('/api/plans').json()
    assert catalog[0]['monthly_cents'] == 0
    assert catalog[1]['agentDaily'] == 4 and catalog[1]['chatPeriod'] == 'month'
    assert catalog[1]['outputTokens'] == 2048
    section.get_by_role('button', name='Audit log', exact=True).click()
    expect(section.get_by_text('Scheduling', exact=True)).to_be_visible()
    expect(section.get_by_text('Alert settings', exact=True)).to_be_visible()
    page.set_viewport_size({'width': 1280, 'height': 824})
    section.get_by_role('button', name='Android', exact=True).click()
    section.get_by_label('App analytics',exact=True).uncheck()
    expect(section.get_by_label('Measure screens without conversation contents')).to_be_disabled()
    section.get_by_role('button',name='Save app settings').click()
    expect(section.get_by_text('Saved version 1')).to_be_visible()
    assert user.get('/api/mobile/android').json()==dict(version=1,analytics=False,screens=False,notifications=True)
    section.get_by_role('button',name='Manage Horus ads').click()
    exercise_ads(page, section)
    exercise_delivery(page)
    web = section.locator('.panel').filter(has=page.get_by_role('heading', name='Web', exact=True))
    web.get_by_label('Sponsor headline').fill('Release test sponsor')
    web.get_by_label('HTTPS destination').fill('https://example.org/')
    web.get_by_label('Enabled').check()
    with page.expect_response(lambda r: r.url.endswith('/api/admin/placement') and r.request.method == 'POST') as slot:
        web.get_by_role('button', name='Save', exact=True).click()
    assert slot.value.ok
    assert user.get('/api/placement?surface=web').json()['ad']['title'] == 'Release test sponsor'
    section.get_by_role('link', name='Creator earnings').click()
    expect(section.get_by_role('button', name='Save rules')).to_be_visible()
    page.screenshot(path='artifacts/admin-creators.png')
    page.locator('#adminNav').click()
    section.get_by_role('button', name='Overview', exact=True).click()
    page.set_viewport_size({'width': 360, 'height': 800})
    page.locator('#lang').click()
    expect(section.get_by_role('heading', name='نظرة عامة', exact=True)).to_be_visible()
    expect(section.get_by_text('حسابات معزولة')).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path='artifacts/admin-arabic.png', full_page=True)
    section.get_by_role('button', name='الذكاء والتكلفة', exact=True).click()
    section.get_by_text('التشغيل وجودة النتائج', exact=True).click()
    panel.get_by_role('button', name='إساءة الاستخدام', exact=True).click()
    panel.get_by_text('ضبط الإعدادات', exact=True).click()
    expect(panel.get_by_role('button', name='حفظ الإعدادات', exact=True)).to_be_disabled()
    expect(panel.get_by_label('العناوين المتطابقة في الشريحة')).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    # The web-only runner has no model relay. Exercise the isolated-mode
    # controls using response fixtures, without enabling real subscriptions.
    demo_context = browser.new_context(locale='en-US', storage_state=page.context.storage_state())
    demo = demo_context.new_page()
    demo.set_viewport_size({'width': 390, 'height': 844})
    def metered_state(route):
        reply = route.fetch()
        data = reply.json()
        data.get('user', data)['membership']['tokens'] = dict(
            cap=1000, enabled=True, used=250, held=50, remaining=700, chat=150,
            agent=100, estimated=0, resetAt=2000000000000, period='day', version=2)
        if 'user' not in data:
            data['membership']['tokens'].update(used=260,remaining=690,agent=110)
        route.fulfill(response=reply, json=data)
    def metered_plans(route):
        reply = route.fetch()
        data = reply.json()
        for plan in data['plans'] if isinstance(data,dict) else data:
            plan['tokens'] = dict(cap=1000, enabled=True, version=2,
                                  period='day' if plan['code']=='Starter' else 'month')
        route.fulfill(response=reply, json=data)
    demo.route('**/api/state', metered_state)
    demo.route('**/api/usage', metered_state)
    demo.route('**/api/plans', metered_plans)
    demo.route(re.compile(r'/api/admin(?:\?.*)?$'), metered_plans)
    demo.goto(origin+'/#agent')
    balance = demo.locator('#tokenBalance')
    expect(balance).to_be_visible()
    # The bar and the adjacent label describe the same available balance.
    expect(balance.locator('progress')).to_have_js_property('value',700)
    assert demo.evaluate('document.documentElement.scrollWidth <= innerWidth')
    if demo.locator('html').get_attribute('lang')=='ar':
        demo.locator('#lang').click()
        expect(demo.locator('html')).to_have_attribute('lang','en')
    balance.click()
    expect(demo.locator('.token-split .token-cell')).to_have_count(4)
    assert [int(value) for value in demo.locator('.token-split .token-cell bdi').all_text_contents()] == [690,150,110,50]
    demo.locator('#adminNav').click()
    demo.locator('#center').get_by_role('button',name='Plans',exact=True).click()
    editor = demo.locator('#center .panel').filter(has_text='Plus')
    shared = editor.get_by_label('Monthly shared tokens',exact=True)
    expect(shared).to_have_value('1000')
    expect(editor.get_by_label('Chat messages',exact=True)).to_be_hidden()
    toggle=editor.get_by_role('checkbox',name='Use shared tokens instead of message and task counts')
    toggle.uncheck()
    expect(editor.get_by_label('Chat messages',exact=True)).to_be_visible()
    toggle.check()
    shared.fill('1200000')
    editor.get_by_label('Agent access',exact=True).select_option('no')
    toggle.uncheck()
    expect(editor.get_by_label('Agent tasks',exact=True)).to_have_value('0')
    toggle.check()
    editor.get_by_label('Agent access',exact=True).select_option('yes')
    assert demo.evaluate('document.documentElement.scrollWidth <= innerWidth')
    demo_context.close()
    native = browser.new_context(locale='en-US', user_agent='AgentPlatformAndroid/3', storage_state=page.context.storage_state())
    mobile = native.new_page()
    mobile.route('**/api/state', metered_state)
    mobile.goto(origin+'/#plans')
    expect(mobile.locator('.token-split .token-cell')).to_have_count(4)
    expect(mobile.locator('#center .plan-grid')).to_have_count(0)
    expect(mobile.locator('#center .plan-price')).to_have_count(0)
    native.close()
    user.dispose()
    browser.close()
