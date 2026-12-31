
import os, time, json, threading, subprocess, tempfile, socket, urllib.request, sqlite3
from contextlib import closing
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect
calls={}
release_reloaded_response=threading.Event()
class Upstream(BaseHTTPRequestHandler):
 def do_POST(self):
  p=json.loads(self.rfile.read(int(self.headers["content-length"])))
  assert p["stream"] and p["max_tokens"]==4096 and p['stream_options']['include_usage']
  content=p["messages"][-1]["content"]
  calls[content]=calls.get(content,0)+1
  if content=="Recover from quota" and calls[content]==1:
   self.send_response(429);self.end_headers();return
  self.send_response(200);self.send_header('Content-Type','text/event-stream');self.end_headers()
  first="First browser chunk ready" if content=="Recover from quota" else "Recovered after reload successfully"
  def send(choice):
   self.wfile.write(('data: '+json.dumps({"choices":[choice]})+'\n\n').encode());self.wfile.flush()
  if content=='Studio table fixture':
   send({"delta":{"content":"| Product | Units |\n| --- | --- |\n| Tea | 2 |"},"finish_reason":"stop"})
   self.wfile.write(b'data: [DONE]\n\n');self.wfile.flush();return
  send({"delta":{"content":first}})
  if content=='Reload while answering':
   if not release_reloaded_response.wait(timeout=20):
    raise RuntimeError('Browser did not release the paused response')
  else:
   time.sleep(1.5)
  send({"delta":{"content":" plus final text"},"finish_reason":"length" if content=="Recover from quota" else "stop"})
  self.wfile.write(b'data: [DONE]\n\n');self.wfile.flush()
 def log_message(self,*a): pass
stub=ThreadingHTTPServer(('127.0.0.1',0),Upstream)
threading.Thread(target=stub.serve_forever,daemon=True).start()
with socket.socket() as sock:
 sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
origin=f'http://127.0.0.1:{port}'
def check_preparation(browser,session,state):
 # A selected thread may be read for a while before the prompt receives focus.
 context=browser.new_context(storage_state=session,service_workers='block',locale='en-US')
 tab=context.new_page()
 tab.clock.install()
 requests=[]
 child,parent=state['threads'][:2]
 def prepare(route):
  payload=route.request.post_data_json
  requests.append(payload)
  route.fulfill(json={'ready':False,'retry':True} if len(requests)!=2 else {'ready':True})
 def branch(route):
  response=route.fetch()
  route.fulfill(response=response,json={**response.json(),'branch':parent})
 tab.route('**/api/state',lambda route:route.fulfill(json={**state,'privateBrowserLive':True,
     'agentReady':False,'inference':True,'voice':False,'talk':False}))
 tab.route('**/api/prepare-workspace',prepare)
 tab.route('**/api/conversation?id='+child['id'],branch)
 tab.goto(origin)
 with tab.expect_response('**/api/prepare-workspace'):
  tab.locator('#chatMode').click()
 expect(tab.locator('#prepareStatus')).to_be_hidden()
 expect(tab.locator('#prompt')).not_to_be_focused()
 tab.clock.fast_forward(12000)
 expect(tab.locator('#prepareStatus')).to_have_text('Workspace ready')
 assert [r['thread'] for r in requests]==[None,None],requests
 with tab.expect_response('**/api/prepare-workspace'):
  tab.locator('#threadRail button[aria-pressed]').first.click()
 with tab.expect_response('**/api/prepare-workspace'):
  tab.get_by_role('button',name='Parent · '+parent['title']).click()
 expect(tab.locator('#prepareStatus')).to_be_hidden()
 tab.locator('#socialNav').click()
 expect(tab.locator('#desk')).to_be_hidden()
 tab.clock.fast_forward(15000)
 assert [r['thread'] for r in requests]==[None,None,child['id'],parent['id']],requests
 assert all(set(r)=={'mode','thread','prepareId'} and r['mode']=='chat' for r in requests)
 context.close()
 print('PASS: deferred reading warmup, source thread preparation and cancellation after navigation')

with tempfile.TemporaryDirectory() as tmp:
 env={**os.environ,'APP_ORIGIN':origin,'PORT':str(port),'HOST':'127.0.0.1','DB_PATH':tmp+'/chat.sqlite','CHAT_GATEWAY_URL':f'http://127.0.0.1:{stub.server_port}','CHAT_MODEL':'browser-test','CHAT_GATEWAY_KEY':'test-only','CHAT_DAILY_TURNS':'4','CHAT_GATEWAY_STREAM':'1','CHAT_MAX_OUTPUT_TOKENS':'4096','GOOGLE_CLIENT_ID':''}
 app=subprocess.Popen(['node','server.mjs'],env=env)
 try:
  for i in range(80):
   try:
    urllib.request.urlopen(origin+'/health',timeout=1).close()
    break
   except OSError: time.sleep(.05)
  else: raise RuntimeError('Isolated Lord AI process did not start')
  with sync_playwright() as pw:
   browser=pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox'])
   page=browser.new_page(viewport={'width':390,'height':844},locale='en-US')
   page.goto(origin)
   page.locator('#handle').fill('fixturechat')
   page.locator('#password').fill('only-test-password')
   page.locator('#authGo').click()
   page.locator('#chatMode').click()
   page.locator('#prompt').fill('Recover from quota')
   page.locator('#submit').click()
   expect(page.locator('#notice')).to_contain_text('It was not counted')
   expect(page.locator('#prompt')).to_have_value('Recover from quota')
   with page.expect_request(lambda req: req.method=='POST' and req.url==origin+'/api/chat'):
    visible_started=time.monotonic()
    page.locator('#submit').click()
   expect(page.get_by_text('First browser chunk ready',exact=True)).to_be_visible()
   print(f'Fixture click-to-first-visible text: {round(1000*(time.monotonic()-visible_started))} ms (not production)',flush=True)
   expect(page.locator('#messages .chat-turns').get_by_text('First browser chunk ready plus final text',exact=True)).to_be_visible()
   expect(page.get_by_text('This reply reached the output limit',exact=False)).to_be_visible()
   page.get_by_role('button',name='Continue reply').click()
   expect(page.locator('#prompt')).to_have_value('Continue the last reply where it stopped, without repeating the earlier text.')
   page.locator('#prompt').fill('Reload while answering')
   page.locator('#submit').click()
   expect(page.get_by_text('Recovered after reload successfully',exact=True)).to_be_visible()
   page.reload()
   page.locator('#chatMode').click()
   check=page.get_by_role('button',name='Check last send')
   expect(check).to_be_visible()
   request_id=page.evaluate("sessionStorage.getItem('lordai.chat.request.fixturechat')")
   assert request_id, 'Reload did not preserve the admitted request ID'
   status_url=origin+'/api/chat/status?id='+request_id
   assert page.request.get(status_url).json()['state']=='reserved'
   check.click()
   expect(page.locator('#notice')).to_contain_text('still running')
   release_reloaded_response.set()
   deadline=time.monotonic()+8
   while page.request.get(status_url).json()['state']!='complete':
    assert time.monotonic()<deadline, 'Disconnected generation was not persisted'
    time.sleep(.05)
   check.click()
   expect(page.locator('#messages .chat-turns').get_by_text('Recovered after reload successfully plus final text',exact=True)).to_be_visible()
   # Compact controls should keep history, search and the newest message reachable.
   rail=page.locator('#threadRail')
   expect(rail.locator('.chat-search')).not_to_be_visible()
   rail.get_by_role('button',name='My chats').click()
   expect(rail.locator('.chat-search')).to_be_visible()
   rail.get_by_role('button',name='New chat').click()
   expect(rail.locator('.chat-search')).not_to_be_visible()
   identity_prompts=['اهلا اسمك ايه','ايه الموديل بتاعك']
   for n,question in enumerate(identity_prompts):
    page.locator('#prompt').fill(question)
    page.locator('#submit').click()
    expect(page.locator('#messages .chat-turns .bubble:not(.mine) p')).to_have_count(n+1)
    expected=['أهلًا، أنا Lord AI. أقدر أساعدك في إيه؟','أنا Lord AI. اسم الموديل الداخلي مش متاح للعرض.']
    expect(page.locator('#messages .chat-turns .bubble:not(.mine) p').last).to_have_text(expected[n])
    expect(page.locator('#prompt')).to_have_value('')
   expect(page.locator('#messages .bubble.mine p').last).to_have_attribute('dir','auto')
   assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
   expect(page.locator('#notice')).not_to_be_visible(timeout=9000)
   page.screenshot(path='artifacts/chat-identity-en.png')
   # Exercise the actual generated URL with a separate, anonymous mobile reader.
   page.get_by_role('button',name='Edit or share',exact=True).last.click()
   studio=page.locator('dialog.suite-dialog')
   studio.get_by_text('Share the original result',exact=True).click()
   studio.get_by_label('Link lifetime',exact=True).select_option('1')
   studio.get_by_role('button',name='Create link for this text',exact=True).click()
   link=studio.locator('[data-issued] input').input_value()
   assert link.startswith(origin+'/api/shared-result#') and len(link.split('#')[1])==43
   reader=browser.new_page(viewport={'width':375,'height':840},locale='en-US')
   observed=[]
   reader.on('request',lambda r:observed.append(r.url))
   reader.goto(link)
   expect(reader.locator('article')).to_have_text(expected[1])
   assert reader.url==origin+'/api/shared-result'
   assert identity_prompts[1] not in reader.locator('body').inner_text()
   assert all(link.split('#')[1] not in x and x.startswith(origin+'/') for x in observed)
   assert not reader.context.cookies()
   # Simulate the same-origin front proxy on a second visit. A temporary refusal
   # must clear private output, allow retry and never be labelled as expiry.
   reader.context.add_cookies([{'url':origin,'name':'edge_fixture','value':'ok','httpOnly':True}])
   attempts=[]
   def edge(route):
    request=route.request
    attempts.append(request.all_headers().get('cookie',''))
    if len(attempts)==1 or 'edge_fixture=ok' not in attempts[-1]:
     route.fulfill(status=403,content_type='text/plain',body='Transient proxy error')
    else:
     route.continue_()
   reader.route('**/api/public-result',edge)
   reader.goto('about:blank')
   reader.goto(link)
   expect(reader.locator('article')).to_contain_text('could not be loaded')
   assert expected[1] not in reader.locator('body').inner_text()
   reader.get_by_role('button',name='Try again',exact=True).click()
   expect(reader.locator('article')).to_have_text(expected[1])
   assert len(attempts)>=2 and all('edge_fixture=ok' in cookie for cookie in attempts)
   assert all(link.split('#')[1] not in x and x.startswith(origin+'/') for x in observed)
   studio.get_by_role('button',name='Revoke link',exact=True).click()
   expect(studio.get_by_role('button',name='Revoke link',exact=True)).to_have_count(0)
   reader.goto('about:blank')
   reader.goto(link)
   expect(reader.locator('article')).to_contain_text('unavailable')
   assert expected[1] not in reader.locator('body').inner_text()
   # Import stays local until Save. The recipient sees a frozen table without
   # private metadata, source conversation or later revisions.
   studio.get_by_text('Import from device',exact=True).click()
   studio.get_by_label('File to import',exact=True).set_input_files({
     'name':'private-client-brief.csv','mimeType':'text/csv','buffer':b'Name,Count\n<img src=x>,2'})
   expect(studio.locator('.studio-grid td').first).to_have_text('<img src=x>')
   expect(studio.locator('.studio-grid img')).to_have_count(0)
   with page.expect_download() as sheet:
    studio.get_by_role('button',name='Save & download',exact=True).click()
   assert sheet.value.suggested_filename=='Lord-AI.xlsx'
   studio.get_by_text('Share saved revision 1',exact=True).click()
   studio.get_by_label('Revision link lifetime',exact=True).select_option('168')
   studio.get_by_role('button',name='Create revision link',exact=True).click()
   snapshot=studio.locator('[data-issued] input').input_value()
   assert snapshot.startswith(origin+'/api/shared-result#')
   studio.get_by_label('Content',exact=True).fill('Name,Count\nPrivate update,5')
   studio.get_by_role('button',name='Save',exact=True).click()
   expect(studio.get_by_text('Share saved revision 2',exact=True)).to_be_visible()
   reader.goto('about:blank')
   reader.goto(snapshot)
   expect(reader.locator('article td').first).to_have_text('<img src=x>')
   expect(reader.locator('article img')).to_have_count(0)
   for private in ['private-client-brief.csv','Private update',identity_prompts[1],expected[1]]:
    assert private not in reader.locator('body').inner_text()
   assert reader.evaluate("document.documentElement.scrollWidth<=innerWidth")
   page.once('dialog',lambda d:d.accept())
   studio.get_by_role('button',name='Delete',exact=True).click()
   expect(studio.get_by_role('button',name='Revoke link',exact=True)).to_have_count(0)
   reader.goto('about:blank')
   reader.goto(snapshot)
   expect(reader.locator('article')).to_contain_text('unavailable')
   reader.close()
   studio.get_by_role('button',name='New file',exact=True).click()
   studio.get_by_label('Name',exact=True).fill('Website layout')
   studio.get_by_label('Format',exact=True).select_option('site')
   studio.get_by_label('Page heading',exact=True).fill('Summer <offers>')
   studio.get_by_label('Page colors',exact=True).select_option('citrus')
   studio.get_by_role('button',name='Add section',exact=True).click()
   studio.get_by_label('Section heading 2',exact=True).fill('Hours')
   studio.get_by_label('Section text 2',exact=True).fill('Mon through Fri')
   expect(studio.locator('.studio-site.studio-citrus h2')).to_have_text('Summer <offers>')
   expect(studio.locator('.studio-site h3')).to_have_count(2)
   with page.expect_download() as site:
    studio.get_by_role('button',name='Save & download',exact=True).click()
   from zipfile import ZipFile
   with ZipFile(site.value.path()) as archive:
    assert archive.namelist()==['index.html']
    html=archive.read('index.html')
    assert b'Summer &lt;offers&gt;' in html and b'Mon through Fri' in html
   print('PASS editable site fields, theme, literal preview and ZIP export')
   print('PASS Studio imported and exported a table, shared an inert snapshot, preserved it on edits and revoked it on deletion')
   studio.get_by_role('button',name='Close',exact=True).click()
   print('PASS shared result link opened as a guest, hid the prompt and was revoked')
   flag=page.locator('#messages .flag-reply').last
   page.once('dialog',lambda d:d.dismiss())
   flag.click()
   expect(flag).to_have_text('Report answer')
   page.once('dialog',lambda d:d.accept())
   with page.expect_request('**/api/answer-report') as reported:
    flag.click()
   assert list(reported.value.post_data_json)==['id']
   expect(flag).to_have_text('Reported')
   # A challenge must leave the draft usable without replaying the request.
   page.route('**/api/chat',lambda route:route.fulfill(status=403,content_type='text/html',headers={'cf-mitigated':'challenge'},body='fixture'))
   page.locator('#prompt').fill('Preserve my attachment draft')
   page.locator('#submit').click()
   expect(page.locator('#notice')).to_contain_text('Browser verification needed')
   expect(page.locator('#prompt')).to_have_value('Preserve my attachment draft')
   expect(page.locator('.chat-reconnect')).to_have_attribute('target','_blank')
   expect(page.locator('#chatDelivery')).to_contain_text('Browser verification needed')
   expect(page.locator('#notice')).not_to_be_visible(timeout=8000)
   expect(page.locator('#chatDelivery')).to_be_visible()
   expect(page.locator('#prompt')).to_have_value('Preserve my attachment draft')
   # Checking the existing ID must show the actual status, never replay the POST.
   page.get_by_role('button',name='Check last send').click()
   expect(page.locator('#chatDelivery')).to_contain_text('No recorded request was found')
   expect(page.locator('#prompt')).to_have_value('Preserve my attachment draft')
   assert calls=={'Recover from quota':2,'Reload while answering':1},calls
   state=page.request.get(origin+'/api/state').json()
   # A UTC reset can occur between admission, reload and this state snapshot.
   # Verify all four receipts, then check the snapshot's own daily counter.
   with closing(sqlite3.connect(f"file:{env['DB_PATH']}?mode=ro",uri=True)) as db:
    receipts=db.execute("""SELECT prompt,period,state FROM inference_uses
      WHERE user=(SELECT id FROM users WHERE handle='fixturechat') AND state!='rejected'
      ORDER BY rowid""").fetchall()
   assert [prompt for prompt,_,status in receipts if status=='complete']==['Recover from quota','Reload while answering',*identity_prompts],receipts
   assert len(receipts)==4,receipts
   membership=state['user']['membership']
   assert membership['chatPeriod']=='day'
   day=datetime.fromtimestamp((membership['chatResetAt']-1)/1000,timezone.utc).date().isoformat()
   assert membership['chatUsed']==sum(period==day for _,period,_ in receipts),(day,receipts,membership['chatUsed'])
   # Read-only recovery of an attachment uses the original selection, never just its name.
   prompt=page.locator('#prompt')
   attachment=page.locator('#chatFile')
   check=page.locator('.chat-check-send')
   old_file={'name':'notes.txt','mimeType':'text/plain','buffer':b'original notes'}
   new_file={**old_file,'buffer':b'replacement notes'}
   page.once('dialog',lambda d:d.accept())
   rail.get_by_role('button',name='New chat').click()
   expect(page.locator('#messages h2')).to_have_text('New conversation')
   prompt.fill('راجع الملاحظات')
   attachment.set_input_files({'name':'notes.txt','mimeType':'text/plain','buffer':b'\xff'})
   page.locator('#submit').click()
   expect(page.locator('#notice')).to_contain_text('PDF, DOCX, XLSX')
   attachment.set_input_files(old_file)
   page.once('dialog',lambda d:d.dismiss())
   rail.get_by_role('button',name='New chat').click()
   expect(prompt).to_have_value('راجع الملاحظات')
   expect(attachment).not_to_have_value('')
   posts=[]
   page.on('request',lambda r:posts.append(r.post_data_json) if r.method=='POST' and r.url==origin+'/api/chat' else None)
   page.route('**/api/chat/status?**',lambda route:route.fulfill(json={
    'state':'complete','id':'saved','thread':state['threads'][0]['id'],'file':1}))
   page.locator('#submit').click()
   expect(page.locator('#chatDelivery')).to_contain_text('Browser verification needed')
   assert 'selection' not in posts[0] and posts[0]['file']['content']=='original notes'
   check.click()
   expect(prompt).to_have_value('')
   expect(attachment).to_have_value('')
   expect(page.locator('#messages .thread-tools')).to_be_visible()
   prompt.fill('Review these notes')
   attachment.set_input_files(old_file)
   page.locator('#submit').click()
   expect(page.locator('#chatDelivery')).to_contain_text('Browser verification needed')
   attachment.set_input_files(new_file)
   check.click()
   expect(check).to_have_count(0)
   rail.get_by_role('button',name='My chats').click()
   rail.locator('button[aria-pressed="true"]').click()
   expect(prompt).to_have_value('Review these notes')
   assert attachment.evaluate('el=>el.files[0].text()')=='replacement notes'
   assert len(posts)==2
   print('PASS: unchanged recovered attachments cleared, same-name replacement draft preserved, two intentional submissions and no replay')
   from document_browser import three_page_pdf
   book={'name':'notes.PDF','mimeType':'application/pdf','buffer':three_page_pdf(page)}
   if not page.locator('#chatAttachment').evaluate('node=>node.open'):
    page.locator('#chatAttachment summary').click()
   attachment.set_input_files(book)
   scope=page.locator('#pdfPages')
   expect(scope).to_be_visible()
   expect(scope).to_have_value('')
   scope.fill('4')
   scope.press('Enter')
   expect(page.locator('#pdfError')).to_be_hidden()
   page.locator('#submit').click()
   expect(page.locator('#pdfError')).to_contain_text('within this PDF')
   assert len(posts)==2
   scope.fill('٢')
   page.locator('#submit').click()
   expect(page.locator('#chatDelivery')).to_contain_text('Browser verification needed')
   assert len(posts)==3
   extract=posts[-1]['file']['content']
   assert '[Page 2]' in extract and 'BETA' in extract and 'ALPHA' not in extract and 'GAMMA' not in extract
   scope.fill('1-3')
   check.click()
   expect(check).to_have_count(0)
   expect(scope).to_have_value('1-3')
   expect(prompt).to_have_value('Review these notes')
   page.locator('#removeChatFile').click()
   expect(scope).to_be_hidden()
   expect(scope).to_have_value('')
   attachment.set_input_files(book)
   scope.fill('2-3')
   attachment.dispatch_event('cancel')
   expect(scope).to_have_value('2-3')
   attachment.set_input_files(old_file)
   expect(scope).to_be_hidden()
   expect(scope).to_have_value('')
   assert len(posts)==3
   print('PASS: PDF page bounds, Arabic numeral selection, scoped POST, draft preservation and attachment reset')
   print('PASS: real mobile-size Chromium signup, definitive 429 preserved composer, streamed first text before EOF, rendered length marker and continuation, reloaded pending turn recovered once without replay, two upstream turns and two local identity turns counted once each')
   check_preparation(browser,page.context.storage_state(),state)
   from creative_browser import check_creative
   check_creative(browser,origin)
   browser.close()
 finally:
  release_reloaded_response.set()
  app.terminate()
  app.wait(timeout=5)
  stub.shutdown()
