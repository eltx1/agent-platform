"""Exercise the Ads console in the disposable test database used by admin_browser.py."""
from urllib.parse import urlsplit
import re
from playwright.sync_api import expect


def exercise_ads(page, section):
    assert urlsplit(page.url).netloc == '127.0.0.1:4173'
    panel = section.locator('.gam-console')
    badge = panel.locator('.gam-tag')
    expect(badge).to_be_visible()
    original = int(badge.inner_text().split()[-1])

    def button(label):
        return panel.get_by_role('button', name=label, exact=True)

    def save(label, version, confirmation=False):
        if confirmation:
            page.once('dialog', lambda dialog: dialog.accept())
        with page.expect_response(lambda r: r.url.endswith('/api/admin/ads') and r.request.method == 'POST') as result:
            button(label).click()
        assert result.value.ok
        expect(badge).to_contain_text(f'Version {version}')
        return result.value.json()

    check = panel.locator('.gam-inventory a[href="/publisher-check.html"]')
    expect(check).to_be_visible()
    expect(check).to_have_attribute('target', '_blank')
    expect(check).to_have_attribute('rel', 'noopener noreferrer')
    # Run the public check in its own browser context without the admin session.
    diagnostic = page.context.browser.new_page(locale='en-US')
    tags = []
    diagnostic.route('https://**/*', lambda r: (tags.append(r.request.url), r.abort()))
    diagnostic.goto('http://127.0.0.1:4173/publisher-check.html')
    expect(diagnostic.locator('output')).to_have_attribute('data-ok', 'true')
    assert not tags
    diagnostic.close()
    print('PASS ad frame diagnostic, no third-party requests')
    panel.locator('[data-choice="pwa"]').click()
    expect(check).to_be_visible()
    panel.locator('[data-choice="web"]').click()
    # All test paths stay disabled, even on the disposable server.
    panel.get_by_role('switch', name='Allow ads across the service').uncheck()
    panel.get_by_label('Feed unit path').fill('/1/not valid')
    button('Save all platforms').click()
    assert panel.get_by_label('Feed unit path').evaluate('(el) => !el.checkValidity()')
    panel.get_by_label('Feed unit path').fill('/1/test_feed')
    panel.get_by_label('Posts between ads').fill('7')
    panel.locator('[data-choice="android"]').click()
    expect(check).to_have_count(0)
    page.set_viewport_size({'width': 360, 'height': 800})
    button('Use default paths in draft').click()
    expect(panel.get_by_label('Native banner path')).to_have_value(re.compile(r'^/23374456398/LordAI/android_banner$'))
    expect(panel.get_by_role('switch', name='Allow ads across the service')).not_to_be_checked()
    assert panel.evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
    page.screenshot(path='artifacts/admin-android-inventory.png', full_page=True)
    panel.get_by_label('Native banner path').fill('/1/test_android')
    panel.locator('[data-choice="ios"]').click()
    expect(check).to_have_count(0)
    panel.get_by_label('Native banner path').fill('/1/test_ios')
    data = save('Save all platforms', original + 1)
    assert data['enabled'] is False
    assert data['surfaces']['web']['interval'] == 7
    assert data['surfaces']['android']['feed'] == '/1/test_android'
    assert data['surfaces']['ios']['feed'] == '/1/test_ios'
    page.set_viewport_size({'width': 390, 'height': 844})
    button('Seller files').click()
    editor = panel.locator('textarea')
    editor.fill('google.com, wrong-id, DIRECT')
    expect(editor).to_have_attribute('aria-invalid', 'true')
    editor.fill('example.org, test, DIRECT')
    button('app-ads.txt').click()
    editor.fill('example.org, app, RESELLER')
    save('Publish app-ads.txt', original + 2, confirmation=True)
    expect(panel.get_by_text('Public URL matches the saved file.')).to_be_visible()
    # A CDN challenge says nothing about Google's crawler or file validity.
    # Never import a challenge response or overwrite unsaved work.
    editor.fill('example.org, pending, RESELLER')
    for headers, status, warning in [
        ({'cf-mitigated': 'challenge'}, 403, 'Cloudflare challenged the check'),
        ({}, 404, 'HTTP 404'),
    ]:
        page.route('**/app-ads.txt', lambda route: route.fulfill(
            status=status, headers=headers, content_type='text/html', body='<html>Check</html>'))
        button('Check URL').click()
        expect(panel.get_by_text(warning, exact=False)).to_be_visible()
        expect(editor).to_have_value('example.org, pending, RESELLER')
        expect(button('Import public copy')).to_be_hidden()
        page.unroute('**/app-ads.txt')
    button('Check URL').click()
    expect(panel.get_by_text('Public URL matches the saved file.')).to_be_visible()
    button('Discard file draft').click()
    expect(editor).to_have_value('example.org, app, RESELLER')
    # Publishing an unrelated file must leave the web draft intact.
    button('ads.txt').click()
    expect(editor).to_have_value('example.org, test, DIRECT')
    save('Publish ads.txt', original + 3, confirmation=True)
    expect(panel.get_by_text('Public URL matches the saved file.')).to_be_visible()
    assert panel.evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
    page.screenshot(path='artifacts/admin-sellers.png', full_page=True)
    button('History').click()
    restored = save(f'Restore Version {original}', original + 4, confirmation=True)
    assert restored['enabled'] is True
    assert restored['surfaces']['android']['feed'] != '/1/test_android'
    page.set_viewport_size({'width': 1280, 'height': 824})
    button('Placements').click()
    expect(panel.get_by_role('switch', name='Allow ads across the service')).to_be_checked()
    page.screenshot(path='artifacts/admin-placements.png', full_page=True)
    print('PASS ad platform controls, seller drafts, publication, public comparison and rollback')


def exercise_delivery(admin):
    """Use real server policy and CSP with an intercepted, offline tag in Chrome."""
    origin = 'http://127.0.0.1:4173'
    publisher = 'http://localhost:4173/publisher-slot.html'
    assert urlsplit(admin.url).netloc == '127.0.0.1:4173'
    api = admin.context.request
    endpoint = origin + '/api/admin/ads'
    before = api.get(endpoint).json()
    surfaces = before['surfaces']
    for name, channel in surfaces.items():
        channel['feed'] = '/12345/' + name
    surfaces['web'].update(rail='/12345/rail', interval=3)
    version = before['version']
    saved = api.post(endpoint, data=dict(version=version, enabled=True, surfaces=surfaces), headers={'Origin': origin})
    assert saved.ok
    posts = [dict(id=str(i), body='Sample post', handle='sample', created=1700000000000, likes=0, replies=0) for i in range(5)]
    fake = """
    (() => {
      const slot = {addService(){}};
      let limited=false, safe=false, rendered, unit;
      Object.assign(window.googletag, {
        defineSlot(name) {unit=name;return slot}, enableServices(){},
        pubads: () => ({
          setPrivacySettings(o){limited=o.limitedAds},
          setForceSafeFrame(value){safe=value},
          addEventListener(type,cb){if(type==='slotRenderEnded')rendered=cb}
        }),
        display() {
          const query=new URLSearchParams(location.search);
          const expected={rail:'/12345/rail',feed:'/12345/web'}[query.get('slot')];
          let isolated=false;
          try { void parent.document; } catch (error) { isolated=error.name==='SecurityError'; }
          // The tag must be able to read its own cookie jar, even if the
          // browser supplies an empty string for third-party storage.
          const cookies=document.cookie;
          if(!isolated || self.origin!=='http://localhost:4173' || document.referrer ||
             document.documentElement.dataset.rejectedForgeries!=='yes' ||
             typeof cookies!=='string' || cookies.includes('parent_marker=') ||
             !limited || !safe || !expected || unit!==expected || query.get('surface')!=='web')
            throw Error('invalid publisher boundary or ad policy');
          rendered({slot,isEmpty:false,size:[300,250]});
        }
      });
      window.googletag.cmd.forEach(cb=>cb());
    })();
    """
    try:
        for surface in ['web', 'android', 'ios']:
            browser = admin.context.browser
            ua = {'web': '', 'android': 'AgentPlatformAndroid/2', 'ios': 'AgentPlatformIOS/2'}[surface]
            ctx = browser.new_context(viewport={'width': 1440, 'height': 920}, locale='en-US',
                                      **({'user_agent': 'Mozilla/5.0 ' + ua} if ua else {}))
            ctx.add_cookies([dict(name='parent_marker', value='parent-only', url=origin)])
            page = ctx.new_page()
            frame_requests = []
            page.on('request', lambda req: frame_requests.append(req) if req.url.startswith(publisher) else None)
            page.set_default_timeout(6500)
            page.on('pageerror', lambda error: print('fixture page error', error))
            page.route('**/api/posts?*', lambda r: r.fulfill(json=posts))
            page.route('**/ad-manager.js*', lambda r: r.abort())
            page.route('https://pagead2.googlesyndication.com/**', lambda r: r.fulfill(
                content_type='application/javascript', headers={'Access-Control-Allow-Origin': '*'}, body=fake))
            if ua:
                page.add_init_script("""(() => {
                  const bridge={postMessage(msg){
                    document.documentElement.dataset.nativeUnit=JSON.parse(msg).unit;
                  }};
                  window.LordNativeAds=bridge;window.webkit={messageHandlers:{LordNativeAds:bridge}};
                })();""")
            else:
                # Offer three invalid starts just before the real message. No
                # network timing assumptions or real Google requests are needed.
                page.add_init_script("""addEventListener('message',event=>{
                  if(location.origin!=='http://localhost:4173' ||
                     !event.isTrusted || event.data?.type!=='lord-start')return;
                  const {origin,source,data}=event;
                  for(const patch of [{origin:'https://example.invalid'}, {source:window},
                                      {data:{...data,unit:'/12345/other'}}]){
                    dispatchEvent(new MessageEvent('message',{origin,source,data,...patch}));
                  }
                  if(!window.googletag && !document.querySelector('script[src]'))
                    document.documentElement.dataset.rejectedForgeries='yes';
                },true);""")
            page.goto(origin + '/#social')
            expect(page.locator('#feed article.post')).to_have_count(5)
            if ua:
                expect(page.locator('html')).to_have_attribute('data-native-unit', '/12345/' + surface)
                expect(page.locator('.lord-placement')).to_have_count(0)
                assert not frame_requests
            else:
                assert page.evaluate("document.cookie.includes('parent_marker=parent-only')")
                expect(page.locator('.lord-placement-rail.filled')).to_have_count(1)
                page.locator('.lord-placement-feed').first.scroll_into_view_if_needed()
                expect(page.locator('.lord-placement-feed.filled')).to_have_count(1)
                assert sorted(req.url for req in frame_requests) == [
                    publisher + '?surface=web&slot=' + slot for slot in ('feed', 'rail')]
                for req in frame_requests:
                    headers = req.all_headers()
                    assert not headers.get('referer') and 'parent_marker=' not in headers.get('cookie', '')
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.locator('#agentNav').click()
            if ua:
                expect(page.locator('html')).to_have_attribute('data-native-unit', '')
            expect(page.locator('.lord-placement')).to_have_count(0)
            ctx.close()
    finally:
        restored = api.post(endpoint, data=dict(version=version + 1, restore=version), headers={'Origin': origin})
        assert restored.ok
    print('PASS isolated web feed and sidebar, native banner messages on both platforms and revocation')
