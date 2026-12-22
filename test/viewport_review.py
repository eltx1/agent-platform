"""Visual and geometry checks. Runs only against a disposable local instance."""
from pathlib import Path
from secrets import token_hex
import hashlib
import os
import sqlite3

from playwright.sync_api import expect, sync_playwright

base = 'http://127.0.0.1:4173'
output = Path('review')
output.mkdir(exist_ok=True)
db_path = Path(os.environ['DB_PATH'])
assert db_path.name == 'interface.sqlite'
password = token_hex(12)
with sqlite3.connect(db_path) as db:
    assert not db.execute('SELECT 1 FROM users').fetchone()
    hashed = hashlib.scrypt(password.encode(), salt=b'fixture', n=16384, r=8, p=1, dklen=64)
    db.execute("INSERT INTO users VALUES('localadmin','demo','fixture',?)", (hashed.hex(),))

errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROME_BIN'), args=['--no-sandbox'])
    for width, height, locale in [(1440, 950, 'en-US'), (390, 844, 'ar-EG'), (320, 710, 'en-US'),
                                  (820, 1080, 'ar-EG'), (1280, 900, 'ar-EG'), (412, 915, 'en-US')]:
        page = browser.new_page(viewport={'width': width, 'height': height}, locale=locale,
                                service_workers='block', reduced_motion='reduce')
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.set_default_timeout(6000)

        def available(route):
            response = route.fetch()
            data = response.json()
            if data.get('user'):
                data['user']['membership']['tokens'] = dict(enabled=True, cap=50000, used=11000,
                    held=1000, remaining=38000, resetAt=2000000000000, period='day')
            route.fulfill(response=response, json={**data, 'agentReady': True, 'voice': True,
                          'agentExtended': True, 'inference': True, 'privateBrowser': True,
                          'browserBinding': 'fixture', 'privateBrowserLive': True, 'passwordSignup': False})

        def capture(label):
            path = output / f'{label}-{width}.png'
            page.screenshot(path=str(path), animations='disabled')
            overflow = page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
            if overflow > 1:
                errors.append((label, width, 'overflow', overflow))
            if label in ['agent', 'chat']:
                controls = page.locator('.workspace-toolbar button')
                expect(controls).to_have_count(5)
                expect(page.locator('#workspaceModes [aria-pressed=true]')).to_have_id(label + 'Mode')
                for button in controls.all():
                    expect(button.locator('svg')).to_be_visible()
                    assert button.evaluate('''el => {
                        const r = el.getBoundingClientRect();
                        return r.width >= 44 && r.height >= 44 && el.scrollWidth <= el.clientWidth + 1 &&
                          el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
                    }'''), (width, label, button.get_attribute('id'))
                visible = page.locator('#submit').evaluate("""button => {
                    const r=button.getBoundingClientRect();
                    const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                    return target && button.contains(target);
                }""")
                if not visible:
                    errors.append((label, width, 'submit obscured'))

        page.route('**/api/state', available)
        # Exercise the real local Google challenge and UI without opening an external account.
        def sdk(route):
            route.fulfill(content_type="text/javascript", headers={"Access-Control-Allow-Origin": "*"},
                          body="export const initializeApp=x=>x, initializeAuth=()=>({}), inMemoryPersistence={}, browserPopupRedirectResolver={}")
        page.route("https://www.gstatic.com/firebasejs/*/*.js", sdk)
        page.goto(base)
        expect(page.locator('#googleButton button')).to_be_enabled()
        expect(page.locator('#guestTitle')).to_be_visible()
        capture('welcome')
        page.locator('#account').click()
        page.locator('#handle').fill('demo')
        page.locator('#password').fill(password)
        page.locator('#authGo').click()
        expect(page.locator('#desk')).to_be_visible()
        page.evaluate('scrollTo(0,0)')
        capture('agent')
        agent, chat, prompt = (page.locator('#' + key) for key in ('agentMode', 'chatMode', 'prompt'))
        rtl = page.locator('html').get_attribute('dir') == 'rtl'
        frame = chat.bounding_box()
        chat.click()
        expect(prompt).to_be_visible()
        capture('chat')
        assert chat.bounding_box() == frame, (width, 'mode shifted', frame, chat.bounding_box())
        prompt.fill('Lord AI • مسودة')
        chat.press('ArrowRight' if rtl else 'ArrowLeft')
        expect(agent).to_be_focused()
        expect(agent).to_have_attribute('aria-pressed', 'true')
        expect(prompt).to_have_value('Lord AI • مسودة')
        agent.press('ArrowLeft' if rtl else 'ArrowRight')
        expect(chat).to_be_focused()
        expect(chat).to_have_attribute('aria-pressed', 'true')
        expect(prompt).to_have_value('Lord AI • مسودة')
        if width <= 420:
            # Simulate the Android content area after the keyboard has opened.
            for mode in (chat, agent):
                mode.click()
                prompt.focus()
                page.set_viewport_size({'width': width, 'height': 430})
                page.wait_for_function('''() => {
                    const field = document.getElementById('prompt').getBoundingClientRect();
                    const send = document.getElementById('submit');
                    const r = send.getBoundingClientRect();
                    return field.top >= 0 && r.bottom <= innerHeight &&
                        send.contains(document.elementFromPoint(r.x+r.width/2,r.bottom-8));
                }''')
                prompt.blur()
                page.set_viewport_size({'width': width, 'height': height})
                page.evaluate('scrollTo(0,0)')
        prompt.fill('')
        for dest, target in [('social', '#feedTitle'), ('plans', '#center .plan-grid'),
                             ('wallet', '#center .wallet-summary'), ('admin', '#center .admin-heading')]:
            page.locator('#'+dest+'Nav').click()
            expect(page.locator(target).first).to_be_visible()
            page.evaluate('scrollTo(0,0)')
            capture(dest)
            if dest == 'wallet':
                assert page.locator('#center .wallet-summary').evaluate(
                    "e=>getComputedStyle(e).backgroundImage.includes('gradient')"), width
        page.locator('#theme').click()
        page.locator('#agentNav').click()
        page.locator('#agentMode').click()
        capture('theme')
        page.close()
    browser.close()
assert not errors, errors
