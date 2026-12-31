"""Private browser controls on a local mobile fixture. No remote sessions or secrets."""
import os
from playwright.sync_api import expect, sync_playwright

viewer_module = """
export default class FixtureViewer extends EventTarget {
  constructor(screen,url,options) {
    super();
    if (!url.endsWith('/api/browser/view') || options.shared !== false ||
        options.wsProtocols.join(',') !== 'binary,lord-view-'+ 'a'.repeat(64)) {
      throw Error('Invalid viewer handoff');
    }
    screen.textContent='Local viewer';
    queueMicrotask(()=>this.dispatchEvent(new Event('connect')));
  }
  disconnect(){this.dispatchEvent(new Event('disconnect'))}
}
"""

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox'])
    page = browser.new_page(viewport={'width':375, 'height':812}, locale='en-US',service_workers='block')
    errors, calls = [], []
    session = {'stale':False, 'open':False}
    page.on('pageerror',lambda error: errors.append(str(error)))
    def state(route):
        response=route.fetch()
        result=response.json()
        result.update(user={'handle':'synthetic','language':'en'},privateBrowser=True,privateBrowserLive=session.get('live',False),browserBinding='fixture')
        route.fulfill(response=response,json=result)
    def control(route):
        body=route.request.post_data_json
        assert body=={'action':body['action'],'binding':'fixture',**({'task':'job-a'} if body.get('task') else {}),**({'attempt':123} if 'attempt' in body else {})}
        action=body['action']
        calls.append(action)
        if session['stale']:
            route.fulfill(status=401,json={'error':'login'})
            return
        if action=='watch':
            if calls.count('watch')==1:
                assert 'task' not in body
                route.fulfill(json={'task':'job-a','preparing':True,'attempt':123})
                return
            assert body['task']=='job-a'
            if calls.count('watch')==2:
                assert body['attempt']==123
            route.fulfill(json={'task':'job-a','attempt':123,'frame':'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                                'review':None if decisions else {'id':'test-decision','detail':'Click the confirmation button','expires':4102444800000}})
            return
        if action not in ('status','extend'):
            session['open']=action=='private'
        if session['open']:
            result={'mode':'private','paused':True,'remainingMs':300000 if action=='extend' else 60000}
            if action=='private':
                result['proof']='a'*64
        else:
            result={'mode':'off','paused':action!='resume'}
        route.fulfill(json=result)
    page.route('**/api/state',state)
    page.route('**/api/browser',control)
    page.route('**/viewer/core/rfb.js',lambda route:route.fulfill(content_type='text/javascript',body=viewer_module))
    page.goto(os.environ.get('LORD_TEST_ORIGIN','http://127.0.0.1:4173')+'/#agent')
    expect(page.locator('#openBrowser')).to_be_visible()
    for width in (320,375,430):
        page.set_viewport_size({'width':width,'height':812})
        assert page.locator('#desk .workspace-toolbar').evaluate(
            'el=>el.scrollWidth<=el.clientWidth && el.offsetHeight<=60'),width
        expect(page.locator('#openBrowser')).to_have_accessible_name('Browser')
        expect(page.locator('#runsButton')).to_have_accessible_name('My tasks')
    page.set_viewport_size({'width':375,'height':812})
    page.locator('#openBrowser').click(timeout=5000)
    status=page.locator('#privateStatus')
    screen=page.locator('#privateScreen')
    renew=page.locator('[data-action=extend]')
    expect(status).to_contain_text('Desktop off. Agent paused')
    expect(page.locator('[data-action=stop]')).to_be_disabled()
    expect(page.locator('[data-action=resume]')).to_be_enabled()
    expect(renew).to_be_hidden()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.once('dialog',lambda d:d.dismiss())
    page.locator('[data-action=erase]').click()
    assert calls==['status']
    page.once('dialog',lambda d:d.accept())
    page.locator('[data-action=erase]').click()
    expect(status).to_contain_text('deleted')
    page.locator('[data-action=private]').click()
    expect(screen).to_have_text('Local viewer')
    expect(renew).to_be_visible()
    page.locator('[data-action=status]').click()
    expect(status).to_contain_text('remaining time')
    expect(screen).to_have_text('Local viewer')
    renew.click()
    expect(page.locator('#privateTime')).to_contain_text('Time left')
    expect(renew).to_be_enabled()
    expect(screen).to_have_text('Local viewer')
    page.once('dialog',lambda d:d.dismiss())
    page.locator('[data-action=resume]').click()
    expect(screen).to_have_text('Local viewer')
    page.once('dialog',lambda d:d.accept())
    page.locator('[data-action=resume]').click()
    expect(status).to_contain_text('available')
    expect(page.locator('[data-action=resume]')).to_be_disabled()
    expect(screen).to_be_empty()
    expect(renew).to_be_hidden()
    page.locator('[data-action=private]').click()
    expect(screen).to_have_text('Local viewer')
    session['stale']=True
    renew.click()
    expect(status).to_contain_text('Session changed')
    expect(screen).to_be_empty()
    expect(renew).to_be_hidden()
    page.locator('#closeBrowser').click()
    expect(page.locator('#privateBrowser')).to_be_hidden()
    expect(page.locator('#openBrowser')).to_be_hidden()
    assert calls==['status','erase','private','status','extend','resume','private','extend']
    session.update(stale=False,live=True,open=False)
    decisions=[]
    def decide(route):
        decisions.append(route.request.post_data_json)
        route.fulfill(json={'ok':True})
    page.route('**/api/studio',decide)
    page.reload()
    page.locator('#openBrowser').click()
    page.locator('[data-action=private]').click()
    expect(screen).to_have_text('Local viewer')
    page.get_by_role('button',name='Hide private screen').click()
    expect(screen).to_be_hidden()
    expect(page.locator('#privateBrowser').get_by_text('Keyboard',exact=True)).to_be_hidden()
    page.get_by_role('button',name='Show private screen').click()
    expect(screen).to_be_visible()
    page.get_by_role('button',name='Enlarge',exact=True).click()
    pan=page.get_by_role('button',name='Pan screen',exact=True)
    expect(pan).to_have_attribute('aria-pressed','true')
    pan.click()
    expect(pan).to_have_attribute('aria-pressed','false')
    page.get_by_role('button',name='Fit screen',exact=True).click()
    expect(pan).to_be_hidden()
    page.once('dialog',lambda d:d.accept())
    page.locator('[data-action=resume]').click()
    expect(status).to_contain_text('available')
    expect(page.locator('[data-action=resume]')).to_be_disabled()
    page.get_by_role('button',name='Watch agent').click()
    expect(status).to_contain_text('automatically')
    review=page.locator('.watch-review')
    expect(review).to_contain_text('Click the confirmation button')
    handoff=page.get_by_role('button',name='Take over after task')
    expect(handoff).to_be_disabled()
    expect(screen.locator('img')).to_have_count(0)
    review.get_by_role('button',name='Decline').click()
    expect(status).to_have_text('Decision saved.')
    expect(handoff).to_be_enabled()
    assert decisions==[{'action':'decline','id':'test-decision'}]
    expect(review).to_be_hidden()
    page.get_by_role('button',name='Close preview').click()
    expect(screen).to_be_empty()
    page.locator('#closeBrowser').click()
    expect(page.locator('#privateBrowser')).to_be_hidden()
    count=calls.count('watch')
    page.locator('#openBrowser').evaluate("el=>el.dispatchEvent(new CustomEvent('preview-task',{detail:'job-a'}))")
    expect(screen.locator('img')).to_be_visible()
    assert calls.count('watch')==count+1
    # A server response after the viewer tab is hidden must not open a
    # private session or send a stop or resume on the user's behalf.
    pending=[]
    def defer(route):
        data=route.request.post_data_json
        if data['action']=='handoff':
            assert data=={'action':'handoff','binding':'fixture','task':'job-a','attempt':123}
            pending.append(route)
        else:
            route.fallback()
    page.route('**/api/browser',defer)
    before=calls.count('private')
    with page.expect_request(lambda r:r.url.endswith('/api/browser') and r.post_data_json.get('action')=='handoff'):
        handoff.click()
    page.evaluate("""() => {
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    expect(status).to_contain_text('Handoff interrupted')
    assert len(pending)==1
    with page.expect_response(lambda r:r.url.endswith('/api/browser')):
        pending[0].fulfill(json={'mode':'off','paused':True})
    page.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
    expect(status).to_contain_text('Handoff interrupted')
    assert calls.count('private')==before
    assert not errors,errors
    browser.close()
