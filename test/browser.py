from playwright.sync_api import sync_playwright
import os, secrets
from pathlib import Path
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox'])
 page=b.new_page(viewport={'width':1365,'height':860},locale='ar-EG')
 errors=[]
 page.on('pageerror',lambda e: errors.append(str(e)))
 page.goto('http://127.0.0.1:4173');page.locator('#account').wait_for()
 Path('artifacts').mkdir(exist_ok=True)
 page.screenshot(path='artifacts/desktop-ar.png')
 page.locator('#compareTool').click();page.locator('#left').fill('واحد\nاثنان');page.locator('#right').fill('اثنان\nثلاثة');page.locator('#submit').click()
 page.locator('#authSwitch').click();page.locator('#handle').fill('user_'+secrets.token_hex(4));page.locator('#password').fill('testing-only-password');page.locator('#authGo').click()
 page.locator('#auth').wait_for(state='hidden');page.locator('#submit').click();page.locator('.result').first.wait_for()
 assert 'ثلاثة' in page.locator('.result').first.inner_text()
 page.locator('#socialNav').click();page.locator('#post').fill('تجربة واجهة');page.locator('#publish').click();page.locator('.post').first.wait_for()
 page.locator('#agentNav').click();page.locator('#lang').click();assert page.locator('html').get_attribute('dir')=='ltr'
 page.locator('#theme').click();page.set_viewport_size({'width':375,'height':812});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 page.locator('#lang').click();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 page.screenshot(path='artifacts/mobile-ar.png')
 assert not errors, errors
 print('Desktop Arabic, registration, list comparison, social publication, English, dark and mobile layouts passed.')
 b.close()
