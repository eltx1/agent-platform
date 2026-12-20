"""Capture real Lord AI mobile pages from an isolated local test installation.
Only local chat/agent providers are test fixtures. All UI, requests, task
execution, file reconciliation, work history and downloads use the app itself.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import json, os, socket, subprocess, threading, time, urllib.request

site = {
    'language':'en','theme':'citrus','brand':'Grove Studio',
    'title':'A little more green, right outside.',
    'summary':'We turn small balconies into gardens. Bring a photo of your space and leave with a plan for your first three plants.',
    'button':'Explore the workshop',
    'sections':[{'title':'Find your light','body':'Map the hours of sunlight on your balcony and pick herbs that will thrive there.'},
                {'title':'Plant your first pot','body':'Learn how to choose soil, make space for roots and water just enough.'}]
}
plan = """## Launch a balcony garden workshop

**Goal**  Fill 12 seats by Friday.

| Day | Action | Owner |
| --- | --- | --- |
| Mon | Confirm venue | Sam |
| Tue | Share invite | Jo |
| Wed | Order supplies | Sam |
| Thu | Send reminders | Jo |

**Friday**  Confirm the final headcount and prepare one starter kit per guest."""
supplies=[('Basil',12,3),('Mint',12,2),('Planters',12,5),('Soil',3,8)]
table='Item,Qty,Cost\n'+'\n'.join(f'{item},{qty},${qty*unit}' for item,qty,unit in supplies)+f'\nTotal,,${sum(q*p for _,q,p in supplies)}'
idea = 'Try “A garden in one pot.”\n\nGive each guest a basil seedling, a clay pot and a little soil. In 30 minutes, everyone goes home with a herb garden and a plan for keeping it alive.'
arabic=os.getenv('PLAY_SCREEN_LANGUAGE','ar')=='ar'
def tr(ar,en): return ar if arabic else en

if arabic:
    idea='جرّب فكرة «حديقة في أصيص».\n\nوزّع على كل ضيف شتلة ريحان وأصيص فخّار وشوية تربة. في نص ساعة، كل واحد هيرجع بيته بنبتة زرعها بإيده وجدول بسيط للعناية بيها.'
    plan="""## خطة ورشة زراعة البلكونة

**الهدف**  حجز ١٢ مقعد قبل الجمعة.

| اليوم | المهمة | المسؤول |
| --- | --- | --- |
| الإثنين | تأكيد المكان | سلمى |
| الثلاثاء | نشر الدعوة | كريم |
| الأربعاء | شراء الخامات | سلمى |
| الخميس | تذكير الضيوف | كريم |

**الجمعة**  راجع عدد الحضور وجهّز لكل ضيف شتلة وأصيص وتربة."""
    table='الصنف,الكمية,التكلفة\nريحان,12,$36\nنعناع,12,$24\nأصص,12,$60\nتربة,3,$24\nالإجمالي,,$144'
    site={'language':'ar','theme':'citrus','brand':'جذور','title':'حديقة صغيرة في بلكونتك',
          'summary':'هات صورة لبلكونتك وارجع بخطة لزراعة أول ثلاث نباتات.','button':'اكتشف الورشة',
          'sections':[{'title':'اعرف اتجاه الشمس','body':'حدّد عدد ساعات الشمس واختار النباتات المناسبة.'},
                      {'title':'ازرع أول نبتة','body':'اختار التربة المناسبة واتعلّم إمتى تسقيها.'}]}
ready=threading.Event()
release=threading.Event()

class LocalTestProvider(BaseHTTPRequestHandler):
    def do_POST(self):
        data=json.loads(self.rfile.read(int(self.headers['content-length'])))
        if self.path=='/run':
            if data.get('format','txt')=='txt':
                ready.set()
                release.wait(15)
            result={'csv':table,'site':json.dumps(site),'txt':plan}[data.get('format','txt')]
            body=json.dumps(dict(result=result,taskId=data['taskId'],workspaceId=data['workspaceId'])).encode()
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(200)
            self.send_header('Content-Type','text/event-stream')
            self.end_headers()
            for choice in [{'delta':{'content':idea}},{'delta':{},'finish_reason':'stop'}]:
                self.wfile.write(('data: '+json.dumps({'choices':[choice]})+'\n\n').encode())
            self.wfile.write(b'data: [DONE]\n\n')
    def log_message(self,*args): pass

def exercise(browser,origin,meter=False):
    page=browser.new_page(viewport={'width':396,'height':880},device_scale_factor=3,is_mobile=True,has_touch=True,
        locale=tr('ar-EG','en-US'),accept_downloads=True,user_agent='Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/128.0.0.0 Mobile Safari/537.36 AgentPlatformAndroid/1.0')
    page.set_default_timeout(12000)
    page.on('pageerror',lambda err: print('UI error',str(err)[:160]))
    # No third-party connection, including tracking or ad requests.
    page.route('**/*',lambda r: r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    el=page.locator
    def capture(name,target=page):
        target.evaluate('document.fonts.ready')
        target.wait_for_timeout(340)
        if target==page:
            expect(el('#notice')).to_have_text('',timeout=5800)
        print('Viewport', name, target.evaluate("""() => {
            const v=visualViewport,root=document.documentElement;
            const boxes=[...document.querySelectorAll('body, main, #desk, #historyList, #historyList > details, .recent-task:first-child, .entry summary, .entry summary span, dialog[open],dialog[open] .dialog-head')];
            return [innerWidth,root.clientWidth,root.scrollWidth,v.width,v.scale,boxes.map(el=>{
                const rect=el.getBoundingClientRect();
                return [el.id||el.tagName, Math.round(rect.x), Math.round(rect.right),el.clientWidth,el.scrollWidth]
            })];
        }"""))
        assert target.evaluate('''() => {
            const root=document.documentElement,v=visualViewport
            return root.scrollWidth<=root.clientWidth && root.clientWidth<=v.width+1 &&
                [...document.querySelectorAll('dialog[open]')].every(el=>{
                    const box=el.getBoundingClientRect()
                    return box.left>=-1 && box.right<=v.width+1
                })
        }'''),name
        if target==page: expect(el('html')).to_have_attribute('dir',tr('rtl','ltr'))
        target.screenshot(path='artifacts/play-'+name+'.png',animations='disabled',caret='hide',scale='device')
        print('Captured',name,flush=True)
    def top():
        page.evaluate('window.scrollTo(0,0)')
    def theme():
        el('#theme').click()
        top()
    def close():
        page.keyboard.press('Escape')
        expect(el('dialog[open]')).to_have_count(0)
        top()
    def pair(name):
        top()
        capture(name+'-light')
        theme()
        capture(name+'-dark')
        theme()
    def prompt(text):
        el('#prompt').fill(text)
    def submit():
        el('#submit').click()
    def task(title,fmt,selector,ext):
        prompt(title)
        el('#agentFormat').select_option(fmt)
        submit()
        if fmt=='txt':
            try:
                expect(runs).to_be_visible()
                if ready.wait(4):
                    expect(runs.locator('.run-working')).to_have_text(tr('بجهّز الرد…','Preparing a response…'),timeout=6500)
                    capture('agent-working')
            finally:
                release.set()
        expect(runs.locator(selector).first).to_be_visible(timeout=21000)
        link=runs.locator(f'a[download$=".{ext}"]').first
        expect(link).to_be_visible()
        capture('agent-'+fmt)
        with page.expect_download() as event:
            link.click()
        with ZipFile(event.value.path()) as z:
            assert z.testzip() is None and z.namelist()
        print('Verified',ext)
    page.goto(origin+'/#signup')
    el('#handle').fill('sam')
    el('#password').fill('local-only-example-pass')
    el('#authGo').click()
    expect(el('#desk')).to_be_visible()
    if arabic and page.locator('html').get_attribute('dir')!='rtl': el('#lang').click()
    expect(el('html')).to_have_attribute('dir',tr('rtl','ltr'))
    if meter:
        expect(el('#tokenBalance')).to_be_visible()
        print('Verified plan meter',el('#tokenBalance').inner_text())
        prompt(tr('خطّط لورشة زراعة البلكونة لـ ١٢ شخص يوم الجمعة.','Plan a balcony garden workshop for 12 people this Friday.'))
        pair('meter-'+tr('ar','en')+'-compose')
        return
    pair('home')
    prompt(tr('خطّط لورشة زراعة البلكونة لـ ١٢ شخص يوم الجمعة.','Plan a balcony garden workshop for 12 people this Friday.'))
    pair('compose')
    prompt('')
    el('#chatMode').click()
    prompt(tr('اقترح فكرة ممتعة لورشة زراعة للمبتدئين.','What’s a fun idea for a beginner gardening workshop?'))
    submit()
    expect(el('#messages .chat-turns .bubble:not(.mine) p').last).to_contain_text(tr('بإيده','herb garden'),timeout=15000)
    pair('chat')
    if arabic:
        el('#messages').evaluate('el => el.scrollTo(0,0)')
        pair('chat-top')
    if el('#voiceOpen').is_visible():
        el('#voiceOpen').click()
        expect(el('#voiceDialog')).to_be_visible()
        capture('voice')
        close()
    el('#agentMode').click()
    capture('after-chat')
    runs=el('dialog.agent-runs')
    task(tr('اعمل خطة لورشة زراعة لـ ١٢ ضيف.','Plan a garden workshop for 12 guests.'),'txt','.run-document strong','docx')
    close()
    task(tr('اعمل ميزانية لخامات الورشة لـ ١٢ ضيف.','Make a supply budget for 12 guests.'),'csv','.run-grid td','xlsx')
    close()
    task(tr('صمّم صفحة لورشة جذور.','Build a workshop page for Grove Studio.'),'site','.run-site','zip')
    with page.expect_popup() as event:
        runs.locator('.run-preview').first.click()
    preview=event.value
    expect(preview.locator('h1')).to_have_text(site['title'])
    capture('site-preview',preview)
    preview.close()
    close()
    pair('history')
    if not arabic:
        el('#agentFile').set_input_files([
            {'name':'Budget.csv','mimeType':'text/csv','buffer':b'Item,Amount\nBasil,36\nMint,24\nPots,60\nSoil,24'},
            {'name':'Receipts.csv','mimeType':'text/csv','buffer':b'Item,Amount\nBasil,36\nMint,24\nPots,60\nSoil,30'}])
        expect(el('#columnFields')).to_be_visible()
        el('#keyColumn').select_option('Item')
        el('#amountColumn').select_option('Amount')
        top()
        capture('file-input')
        submit()
        expect(runs.locator('.run-comparison dd')).to_have_text(['144','150','6'])
        capture('reconcile')
        close()
    el('#runsButton').click()
    expect(runs.locator('.run-list')).to_be_visible()
    capture('tasks')
    close()
    el('#openStudio').click()
    studio=el('dialog.suite-dialog')
    studio.get_by_role('button',name=tr('المشاريع','Projects'),exact=True).click()
    studio.locator('input[type=text]').first.fill(tr('جذور','Grove Studio'))
    studio.locator('textarea').first.fill(tr('بننظّم ورش زراعة للمبتدئين. كل مجموعة فيها ١٢ شخص. استخدم لغة بسيطة وخطوات قصيرة وسهلة التنفيذ.','We run garden workshops for first-time growers. Keep each group to 12 people. Use everyday words and short, practical steps.'))
    capture('project-input')
    studio.get_by_role('button',name=tr('حفظ المشروع','Save project'),exact=True).click()
    expect(studio.get_by_role('button',name=tr('مهمة جديدة','New task'),exact=True)).to_be_visible()
    capture('project')
    studio.get_by_role('button',name=tr('مهمة جديدة','New task'),exact=True).click()
    studio.locator('select').first.select_option('marketing')
    studio.locator('textarea').first.fill(tr('اكتب دعوة لطيفة للمشاركة في ورشة زراعة البلكونة الجاية.','Write a friendly invitation for our next balcony garden workshop.'))
    capture('specialist')
    studio.get_by_role('button',name=tr('البحث والفريق','Research & team'),exact=True).click()
    expect(studio.locator(':scope > .suite-panel')).not_to_be_empty()
    capture('research')
    studio.get_by_role('button',name=tr('الربط','Connections'),exact=True).click()
    expect(studio.locator(':scope > .suite-panel')).not_to_be_empty()
    capture('connections')

Path('artifacts').mkdir(exist_ok=True)
# A second, separate test uses a new disposable database and the current
# plan mode. It only composes a draft and never submits a metered job.
for meter,arabic in [(False,arabic),(True,True),(True,False)]:
  with TemporaryDirectory() as temp:
    broker=ThreadingHTTPServer(('127.0.0.1',0),LocalTestProvider)
    threading.Thread(target=broker.serve_forever,daemon=True).start()
    gateway=f'http://127.0.0.1:{broker.server_port}'
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    origin=f'http://127.0.0.1:{port}'
    env={**os.environ,'HOST':'127.0.0.1','PORT':str(port),'APP_ORIGIN':origin,'DB_PATH':temp+'/local.sqlite',
         'AGENT_BROKER_URL':gateway+'/run','AGENT_BROKER_KEY':'test','AGENT_WORKER_MODE':'external','AGENT_EXTENDED_PROTOCOL':'1',
         'CHAT_GATEWAY_URL':gateway,'CHAT_MODEL':'local-test','CHAT_GATEWAY_KEY':'test-only','CHAT_DAILY_TURNS':'4',
         'CHAT_GATEWAY_STREAM':'1','CHAT_MAX_OUTPUT_TOKENS':'4096','GOOGLE_CLIENT_ID':''}
    if meter:
        env.update(LORD_PRIVATE_BROWSER='1',LORD_TENANT_OWNERS='*',
                   LORD_TENANT_LIVE='1',LORD_TENANT_KEY=os.urandom(32).hex())
    web=subprocess.Popen(['node','server.mjs'],env=env)
    worker=None
    try:
        for _ in range(90):
            try:
                urllib.request.urlopen(origin+'/health',timeout=1).close()
                break
            except OSError: time.sleep(.1)
        else: raise RuntimeError('Isolated server did not start')
        if not meter: worker=subprocess.Popen(['node','lib/agent-worker.mjs'],env=env)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'),args=['--no-sandbox'])
            try:
                exercise(browser,origin,meter)
            except Exception:
                if browser.contexts and browser.contexts[0].pages:
                    image=browser.contexts[0].pages[0]
                    if image.locator('#desk').is_visible():
                        image.screenshot(path='artifacts/play-debug.png',animations='disabled')
                raise
            browser.close()
    finally:
        release.set()
        if worker: worker.terminate();worker.wait()
        web.terminate();web.wait()
        broker.shutdown()
