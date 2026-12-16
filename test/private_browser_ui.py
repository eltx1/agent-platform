"""Private browser controls on a local mobile fixture. No remote sessions or secrets."""
import os
from playwright.sync_api import expect, sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox'])
    page = browser.new_page(viewport={'width':375, 'height':812}, locale='en-US')
    errors, calls = [], []
    page.on('pageerror',lambda error: errors.append(str(error)))
    def state(route):
        response=route.fetch()
        result=response.json()
        result.update(user={'handle':'synthetic','language':'en'},privateBrowser=True)
        route.fulfill(response=response,json=result)
    def control(route):
        body=route.request.post_data_json
        assert list(body)==['action']
        calls.append(body['action'])
        route.fulfill(json={'mode':'off','paused':body['action']!='resume'})
    page.route('**/api/state',state)
    page.route('**/api/browser',control)
    page.goto('http://127.0.0.1:4173/#agent')
    page.locator('#openBrowser').click(timeout=5000)
    status=page.locator('#privateStatus')
    expect(status).to_contain_text('paused')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.once('dialog',lambda d:d.dismiss())
    page.locator('[data-action=erase]').click()
    assert calls==['status']
    page.once('dialog',lambda d:d.accept())
    page.locator('[data-action=erase]').click()
    expect(status).to_contain_text('deleted')
    page.locator('[data-action=resume]').click()
    expect(status).to_contain_text('available')
    page.locator('#closeBrowser').click()
    expect(page.locator('#privateBrowser')).to_be_hidden()
    assert calls==['status','erase','resume']
    assert not errors,errors
    browser.close()
