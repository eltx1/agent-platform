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

    # All test paths stay disabled, even on the disposable server.
    panel.get_by_role('switch', name='Allow ads across the service').uncheck()
    panel.get_by_label('Feed unit path').fill('/1/not valid')
    button('Save all platforms').click()
    assert panel.get_by_label('Feed unit path').evaluate('(el) => !el.checkValidity()')
    panel.get_by_label('Feed unit path').fill('/1/test_feed')
    panel.get_by_label('Posts between ads').fill('7')
    panel.locator('[data-choice="android"]').click()
    page.set_viewport_size({'width': 360, 'height': 800})
    button('Use default paths in draft').click()
    expect(panel.get_by_label('Native banner path')).to_have_value(re.compile(r'^/23374456398/LordAI/android_banner$'))
    expect(panel.get_by_role('switch', name='Allow ads across the service')).not_to_be_checked()
    assert panel.evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
    page.screenshot(path='artifacts/admin-android-inventory.png', full_page=True)
    panel.get_by_label('Native banner path').fill('/1/test_android')
    panel.locator('[data-choice="ios"]').click()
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
          if(!limited || !safe || self.origin!=='null' || document.referrer || !['/12345/web','/12345/rail'].includes(unit))throw Error('invalid fixture');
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
            page = ctx.new_page()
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
            page.goto(origin + '/#social')
            expect(page.locator('#feed article.post')).to_have_count(5)
            if ua:
                expect(page.locator('html')).to_have_attribute('data-native-unit', '/12345/' + surface)
                expect(page.locator('.lord-placement')).to_have_count(0)
            else:
                expect(page.locator('.lord-placement-rail.filled')).to_have_count(1)
                page.locator('.lord-placement-feed').first.scroll_into_view_if_needed()
                expect(page.locator('.lord-placement-feed.filled')).to_have_count(1)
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
