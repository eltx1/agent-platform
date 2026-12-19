
import os, time, json, threading, subprocess, tempfile, socket, urllib.request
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
   for n,question in enumerate(['اهلا اسمك ايه','ايه الموديل بتاعك']):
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
   assert state['user']['membership']['chatUsed']==4,state
   print('PASS: real mobile-size Chromium signup, definitive 429 preserved composer, streamed first text before EOF, rendered length marker and continuation, reloaded pending turn recovered once without replay, two upstream turns and two local identity turns counted once each')
   from creative_browser import check_creative
   check_creative(browser,origin)
   browser.close()
 finally:
  release_reloaded_response.set()
  app.terminate()
  app.wait(timeout=5)
  stub.shutdown()
