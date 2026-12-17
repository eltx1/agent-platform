from playwright.sync_api import expect, sync_playwright
import os, re, secrets
from pathlib import Path
from social_browser import social_flows
from messages_browser import messages_flow
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox'])
 page=b.new_page(viewport={'width':1365,'height':860},locale='ar-EG')
 errors=[]
 page.on('pageerror',lambda e: errors.append(str(e)))
 origin='http://127.0.0.1:4173'
 visitor=b.new_page(locale='fr-FR')
 visitor.on('pageerror',lambda e: errors.append(str(e)))
 visitor.goto(origin)
 for language,hint in [('en',re.compile('username',re.I)),('ar','اسم مستخدم')]:
  expect(visitor.locator('#authGo')).to_be_enabled()
  expect(visitor.locator('html')).to_have_attribute('lang',language)
  visitor.locator('#landing .launch').click()
  visitor.locator('#handle').fill('guest@example.com')
  expect(visitor.locator('#authError')).to_contain_text(hint)
  for invalid in ['.name','test..name','test.']:
   visitor.locator('#handle').fill(invalid)
   assert not visitor.locator('#handle').evaluate('el => el.validity.valid')
  visitor.locator('#handle').fill('sample.member')
  assert visitor.locator('#handle').evaluate('el => el.validity.valid')
  visitor.locator('#handle').fill('demo_member')
  expect(visitor.locator('#authError')).to_be_empty()
  if language=='en':
   visitor.locator('#lang').click()
   visitor.reload()
 visitor.close()
 no_storage=b.new_page(locale='en-US')
 no_storage.on('pageerror',lambda e: errors.append(str(e)))
 no_storage.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new Error('storage disabled')}})")
 no_storage.goto(origin)
 expect(no_storage.locator('#authGo')).to_be_enabled()
 no_storage.locator('#lang').click()
 expect(no_storage.locator('#guestTitle')).to_contain_text('سلّم المهمة')
 no_storage.reload()
 expect(no_storage.locator('html')).to_have_attribute('lang','ar')
 no_storage.close()
 page.goto(origin)
 expect(page.locator('#guestTitle')).to_be_visible()
 expect(page.locator('#googleAccess')).to_be_hidden()
 expect(page.locator('#desk')).to_be_hidden()
 Path('artifacts').mkdir(exist_ok=True)
 page.screenshot(path='artifacts/desktop-ar.png')
 page.locator('[data-example="compare"]').click()
 expect(page.locator('#demoRows')).to_contain_text('الاختبار')
 page.locator('[data-example="write"]').click()
 expect(page.locator('#demoResultTitle')).to_have_text('مسودة الرسالة')
 page.set_viewport_size({'width':375,'height':812})
 for language in ['ar','en']:
  if language=='en': page.locator('#lang').click()
  expect(page.locator('#landing .launch')).to_be_in_viewport()
  expect(page.locator('#account')).to_be_in_viewport()
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
  page.screenshot(path=f'artifacts/guest-mobile-{language}.png')
  expect(page.locator('#quickAccess #authGo')).to_be_in_viewport()
  expect(page.locator('#quickAccess input')).to_have_count(2)
  page.locator('#account').click()
  expect(page.locator('#quickAccess #authGo')).to_have_text('دخول' if language=='ar' else 'Sign in')
  expect(page.locator('#password')).to_have_attribute('autocomplete','current-password')
  page.locator('#handle').fill('demo_member')
  page.locator('#landing .launch').click()
  expect(page.locator('#handle')).to_have_value('demo_member')
  expect(page.locator('#password')).to_have_attribute('autocomplete','new-password')
  page.reload()
  expect(page.locator('#quickAccess #authGo')).to_be_visible()
  expect(page.locator('#auth')).to_be_hidden()
  page.locator('.guest-footer a').click()
  expect(page.locator('#social')).to_be_visible()
  page.locator('#account').click()
  expect(page.locator('#auth')).to_be_visible()
  page.locator('#close').click()
  expect(page.locator('#auth')).to_be_hidden()
  page.locator('.brand').click()
  expect(page.locator('#landing')).to_be_visible()
 page.locator('#lang').click()
 page.set_viewport_size({'width':1365,'height':860})
 page.locator('[data-example="compare"]').click()
 page.locator('#useExample').click()
 expect(page.locator('#handle')).to_be_focused()
 page.reload()
 expect(page.locator('#guestTitle')).to_be_visible()
 expect(page.locator('[data-example="compare"]')).to_have_attribute('aria-pressed','true')
 expect(page.locator('#authForm input')).to_have_count(2)
 page.locator('#landing .login-link').click()
 expect(page.locator('#authGo')).to_have_text('دخول')
 page.locator('#landing .launch').click()
 handle='user.'+secrets.token_hex(4)
 password='testing-only-password'
 page.locator('#handle').fill(handle);page.locator('#password').fill(password);page.locator('#authGo').click()
 expect(page.locator('#auth')).to_be_hidden()
 expect(page.locator('#desk')).to_be_visible()
 expect(page.locator('#landing')).to_be_hidden()
 expect(page.locator('#left')).to_have_value('البحث\nالتصميم')
 expect(page.locator('#right')).to_have_value('التصميم\nالاختبار')
 assert page.request.get(origin+'/api/state').json()['work'] == []
 page.reload()
 expect(page.locator('#account')).to_have_text('@'+handle)
 expect(page.locator('#desk')).to_be_visible()
 page.locator('#compareTool').click();page.locator('#left').fill('واحد\nاثنان');page.locator('#right').fill('اثنان\nثلاثة');page.locator('#submit').click()
 page.locator('.result').first.wait_for()
 assert 'ثلاثة' in page.locator('.result').first.inner_text()
 page.locator('#socialNav').click();page.locator('#post').fill('تجربة واجهة');page.locator('#publish').click();page.locator('.post').first.wait_for()
 page.screenshot(path='artifacts/social-desktop-ar.png')
 page.locator('#agentNav').click();page.locator('#lang').click();assert page.locator('html').get_attribute('dir')=='ltr'
 page.locator('#theme').click();page.set_viewport_size({'width':375,'height':812});assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 page.locator('#lang').click();assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 page.screenshot(path='artifacts/mobile-ar.png')
 page.locator('#plansNav').click()
 page.locator('#center .plan-grid').wait_for()
 assert page.locator('#center .plan-grid .panel').count()==4
 page.locator('#center .plan-grid .panel').nth(1).get_by_role('button').click()
 page.get_by_role('button',name='إلغاء طلب الباقة').wait_for()
 page.screenshot(path='artifacts/membership-mobile-ar.png')
 from document_browser import document_checks
 document_checks(page)
 page.locator('#socialNav').click()
 page.locator('.post').first.get_by_role('button',name='استخدم في Agent').click()
 assert page.locator('#prompt').input_value()=='تجربة واجهة'
 page.locator('#chatMode').click()
 page.locator('#prompt').fill('مشروع خاص');page.locator('#submit').click()
 page.locator('#messages .bubble').first.wait_for()
 page.locator('#prompt').fill('نكمل هنا');page.locator('#submit').click()
 page.locator('#messages .bubble').nth(1).wait_for()
 page.screenshot(path='artifacts/conversation-mobile-ar.png')
 page.locator('#chatAttachment summary').click()
 page.locator('#chatFile').set_input_files({'name':'notes.txt','mimeType':'text/plain','buffer':b'private fixture'})
 page.locator('#prompt').fill('راجع الملاحظات')
 page.locator('#submit').click()
 page.get_by_role('button',name='📎 notes.txt').click()
 page.get_by_text('private fixture',exact=True).wait_for()
 page.locator('#messages').get_by_role('button',name='تحويل إلى مهمة').last.click()
 assert page.locator('#prompt').input_value()=='راجع الملاحظات'
 page.locator('#submit').click()
 expect(page.locator('#prompt')).to_have_value('')
 page.locator('#runsButton').click()
 runs=page.locator('dialog.agent-runs')
 runs.get_by_role('button',name='راجع الملاحظات',exact=True).click()
 runs.get_by_text('سجل المهمة',exact=True).wait_for()
 page.screenshot(path='artifacts/task-mobile-ar.png')
 runs.get_by_role('button',name='المحادثة الأصلية',exact=False).click()
 page.locator('#messages .focused-entry').wait_for()
 assert 'راجع الملاحظات' in page.locator('#messages .focused-entry').inner_text()
 social_flows(page)
 page.get_by_role('link',name='مجتمعات',exact=True).click()
 panel=page.locator('#center')
 panel.get_by_text('أنشئ مجتمعًا',exact=True).click()
 group='مجتمع '+secrets.token_hex(4)
 panel.get_by_label('اسم المجتمع',exact=True).fill(group)
 panel.get_by_role('button',name='إنشاء',exact=True).click()
 panel.get_by_role('heading',name=group).wait_for()
 panel.get_by_label('اكتب منشورًا عامًا').fill('منشور المجتمع')
 panel.get_by_role('button',name='نشر',exact=True).click()
 panel.get_by_text('منشور المجتمع',exact=True).wait_for()
 page.screenshot(path='artifacts/community-mobile-ar.png')
 page.locator('#walletNav').click()
 page.locator('#center a[href="#creator"]').click()
 page.locator('#center h1, #center h2').first.wait_for()
 page.locator('#walletNav').click()
 page.locator('#center a[href="#creator"]').wait_for()
 assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 page.screenshot(path='artifacts/member-wallet-mobile-ar.png')
 messages_flow(page)
 page.goto(origin)
 expect(page.locator('#desk')).to_be_visible()
 page.once('dialog',lambda d: d.accept())
 page.locator('#account').click()
 expect(page.locator('#landing')).to_be_visible()
 expect(page.locator('#desk')).to_be_hidden()
 page.goto(origin+'/#login')
 page.locator('#handle').fill(handle);page.locator('#password').fill(password);page.locator('#authGo').click()
 expect(page.locator('#account')).to_have_text('@'+handle)
 expect(page.locator('#desk')).to_be_visible()
 # Use a disposable server and a local stand-in for the external button.
 import subprocess
 import time
 import urllib.request
 google_origin='http://127.0.0.1:4187'
 test_server=subprocess.Popen(['node','server.mjs'],env={**os.environ,'PORT':'4187','APP_ORIGIN':google_origin,'DB_PATH':':memory:','GOOGLE_CLIENT_ID':'fixture'})
 try:
  for _ in range(50):
   try:
    with urllib.request.urlopen(google_origin+'/health'): break
   except OSError: time.sleep(.1)
  guest=b.new_page(locale='en-US',viewport={'width':375,'height':812})
  guest.on('pageerror',lambda e: errors.append(str(e)))
  guest.route('https://accounts.google.com/gsi/client',lambda route:route.fulfill(content_type='text/javascript',body="""
    window.google={accounts:{id:{
      initialize(options){this.receive=options.callback;},
      renderButton(parent,options){
        const button=document.createElement('button');
        button.type='button';
        button.textContent=options.locale+' Google';
        button.onclick=()=>this.receive({credential:'invalid-test-credential'});
        parent.append(button);
      }
    }}};
  """))
  guest.goto(google_origin)
  guest.get_by_role('button',name='en Google').click()
  expect(guest.locator('#authError')).to_contain_text('Google sign-in failed')
  guest.locator('#account').click()
  expect(guest.locator('#googleAccess')).to_be_visible()
  guest.locator('#lang').click()
  expect(guest.get_by_role('button',name='ar Google')).to_be_visible()
  expect(guest.locator('#authGo')).to_be_enabled()
  guest.close()
 finally:
  test_server.terminate()
  test_server.wait()
 assert not errors, errors
 print('Desktop Arabic, registration, list comparison, social publication, English, dark and mobile layouts passed.')
 b.close()

# Run the registration and reflow checks in the existing browser CI.
if __name__ == "__main__":
 import runpy
 runpy.run_path(str(Path(__file__).with_name("auth_browser.py")))
 runpy.run_path(str(Path(__file__).with_name("redesign_browser.py")))
 runpy.run_path(str(Path(__file__).with_name("tenant_profiles.py")))
 runpy.run_path(str(Path(__file__).with_name("private_browser_ui.py")))
