"""Registration diagnostics and session recovery on the local browser-test server."""
import os
import re
from secrets import token_hex
from playwright.sync_api import expect, sync_playwright

origin = 'http://127.0.0.1:4173'
register = origin + '/api/register'
blocked = dict(status=403, content_type='text/html', body='<p>private-block-details</p>')
failures = [
    ('origin', dict(status=403, json={'error': 'origin'})),
    ('403', blocked),
    ('verification', dict(blocked, headers={'cf-mitigated': 'challenge'})),
]
errors = []


def signup_page(browser):
    page = browser.new_page(locale='en-US', viewport={'width': 375, 'height': 812},
                            service_workers='block')
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(origin + '/#signup')
    expect(page.locator('#authGo')).to_be_enabled()
    page.locator('#handle').fill('signup.' + token_hex(5))
    page.locator('#password').fill('local-fixture-only')
    return page


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'), args=['--no-sandbox'])
    guest = signup_page(browser)
    check = guest.locator('#authCheck')
    expect(check).to_be_visible()
    expect(check).to_have_attribute('type', 'button')
    expect(check).to_have_text('Check connection')
    expect(guest.locator('#authForm #authCheck')).to_have_count(0)
    checks = []

    def diagnose(route):
        req = route.request
        checks.append(req.method == 'POST' and req.post_data_json == {'check': True})
        if reply:
            route.fulfill(**reply)
        else:
            route.continue_()

    guest.route(register, diagnose)
    for count, (message, reply) in enumerate([('ready', None), *failures], 1):
        check.click()
        expect(guest.locator('#authStatus')).to_be_visible()
        expect(guest.locator('#authStatus')).to_contain_text(re.compile(message, re.I))
        assert checks == [True] * count
        assert 'private-block-details' not in guest.content()
    guest.close()

    switched = signup_page(browser)
    switched.route(register, lambda route: route.fulfill(json={'ok': True}))
    switched.route(origin + '/api/state', lambda route: route.fulfill(json={'user': {'handle': 'other.member'}}))
    switched.locator('#authGo').click()
    expect(switched.locator('#authError')).to_contain_text('Session changed')
    expect(switched.locator('#desk')).to_be_hidden()
    expect(switched.locator('#password')).to_have_value('')
    switched.close()

    dialog = browser.new_page(locale='en-US')
    dialog.goto(origin + '/#social')
    expect(dialog.locator('#authGo')).to_be_enabled()
    dialog.locator('#account').click()
    dialog.locator('#auth #authCheck').click()
    expect(dialog.locator('#auth #authStatus')).to_contain_text('Connection ready')
    dialog.close()

    page = signup_page(browser)
    submit, error = page.locator('#authGo'), page.locator('#authError')
    calls = []
    page.on('request', lambda req: calls.append(req.method) if req.url == register else None)
    for count, (message, reply) in enumerate(failures[:2], 1):
        page.route(register, lambda route: route.fulfill(**reply), times=1)
        submit.click()
        expect(error).to_be_visible()
        expect(error).to_contain_text(re.compile(message, re.I))
        expect(submit).to_be_enabled()
        assert 'private-block-details' not in page.content()
        assert calls == ['POST'] * count

    calls.clear()
    reads = []

    def load_session(route):
        reads.append(route.request.method)
        if len(reads) == 1:
            route.fulfill(status=503, json={'error': 'server_error'})
        else:
            route.continue_()

    page.route(origin + '/api/state', load_session)
    submit.click()
    expect(page.locator('#desk')).to_be_visible()
    assert calls == ['POST'] and reads == ['GET', 'GET']
    assert not errors, errors
    browser.close()
