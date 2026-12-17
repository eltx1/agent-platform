"""Exercise the Ads console in the disposable test database used by admin_browser.py."""
from urllib.parse import urlsplit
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
