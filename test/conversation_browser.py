"""End-to-end mobile chat smoke test against isolated fixtures. Set CHROME_BIN."""
import json, os, socket, sqlite3, subprocess, tempfile, threading, time, urllib.request, uuid
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import expect, sync_playwright

calls=[]
class Upstream(BaseHTTPRequestHandler):
 def do_POST(self):
  req=json.loads(self.rfile.read(int(self.headers["content-length"])))
  calls.append(req["messages"])
  payload=json.dumps({"choices":[{"message":{"content":f"Test output {len(calls)}"},"finish_reason":"stop"}],
                      "usage":{"prompt_tokens":41,"completion_tokens":7}}).encode()
  self.send_response(200)
  self.send_header('Content-Type','application/json')
  self.end_headers()
  self.wfile.write(payload)

stub=ThreadingHTTPServer(('127.0.0.1',0),Upstream)
threading.Thread(target=stub.serve_forever,daemon=True).start()
with socket.socket() as sock:
 sock.bind(('127.0.0.1',0))
 port=sock.getsockname()[1]
origin=f'http://127.0.0.1:{port}'
with tempfile.TemporaryDirectory() as tmp:
 gateway=f'http://127.0.0.1:{stub.server_port}'
 env={**os.environ,'APP_ORIGIN':origin,'PORT':str(port),'HOST':'127.0.0.1','DB_PATH':tmp+'/chat.sqlite',
      'CHAT_GATEWAY_URL':gateway,'CHAT_MODEL':'browser-test','CHAT_GATEWAY_KEY':'test-only','CHAT_DAILY_TURNS':'30',
      'CHAT_GATEWAY_STREAM':'0','CHAT_MAX_OUTPUT_TOKENS':'4096','GOOGLE_CLIENT_ID':'',
      'AGENT_BROKER_URL':gateway+'/run','AGENT_BROKER_KEY':'test','AGENT_EXTENDED_PROTOCOL':'1','AGENT_WORKER_MODE':'external'}
 app=subprocess.Popen(['node','server.mjs'],env=env)
 try:
  for i in range(80):
   try:
    urllib.request.urlopen(origin+'/health',timeout=1).close()
    break
   except OSError: time.sleep(.05)
  else: raise RuntimeError('Isolated Lord AI process did not start')
  with sync_playwright() as pw, closing(sqlite3.connect(env['DB_PATH'])) as db:
   browser=pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox'])
   page=browser.new_page(viewport={'width':390,'height':844},locale='en-US')
   page.set_default_timeout(12000)
   errors=[]
   page.on("pageerror", lambda e: errors.append(str(e)))
   page.on("response", lambda r: print(r.status,r.url) if r.status>=400 else None)
   page.goto(origin)
   page.locator('#handle').fill('fixturechat')
   page.locator('#password').fill('only-test-password')
   page.locator('#authGo').click()
   page.locator('#chatMode').click()
   def click(name):
    page.get_by_role('button',name=name,exact=True).first.click()
   def fill(name,text):
    page.get_by_label(name,exact=True).fill(text)
   def check(text):
    expect(page.get_by_text(text,exact=True).first).to_be_visible()
   # A handle mismatch simulates a sign-in change in another tab.
   stale=page.request.post(origin+'/api/conversation/instructions',data={'action':'read','expectedHandle':'different'},
                           headers={'Origin':origin})
   assert stale.status==401
   click('My chats')
   click('Personal instructions')
   fill('Your preferences','Prefer metric')
   click('Save instructions')
   click('Temporary chat')
   fill('Temporary message','unique temporary content')
   click('Send privately')
   check('Test output 1')
   fill('Temporary message','private followup')
   click('Send privately')
   check('Test output 2')
   assert 'unique temporary content' in str(calls[1]) and 'Prefer metric' not in str(calls[1])
   click('Close')
   assert db.execute('SELECT prompt FROM inference_uses').fetchall()==[('',),('',)]
   assert db.execute('SELECT count(*) FROM work').fetchone()==(0,)
   assert db.execute('SELECT count(*) FROM conversations').fetchone()==(0,)
   assert 'unique temporary content' not in page.evaluate("JSON.stringify([localStorage,sessionStorage])")
   click('Temporary chat')
   expect(page.locator('.conversation-temporary')).to_be_empty()
   click('Close')
   page.locator('#prompt').fill('Make a sample table')
   page.locator('#submit').click()
   check('Test output 3')
   assert 'Prefer metric' in str(calls[2]) and 'unique temporary content' not in str(calls[2])
   click('Branch from here')
   expect(page.get_by_text('From parent')).to_be_visible()
   page.locator('#prompt').fill('Please reformat')
   page.locator('#submit').click()
   check('Test output 4')
   assert 'Test output 3' in str(calls[3])
   click('Compare reply')
   click('Compare and synthesize')
   check('Choose or paste both answers.')
   fill('Text Answer B','Second sample')
   click('Compare and synthesize')
   check('Test output 5')
   assert 'Test output 3' in str(calls[4]) and 'Second sample' in str(calls[4])
   with page.expect_response(lambda r:r.url==origin+'/api/work' and r.status==201):
    click('Run my request in Agent')
   title,context=db.execute("SELECT w.title,o.context FROM work w JOIN agent_options o ON w.id=o.job WHERE w.mode='agent'").fetchone()
   assert 'Compare answers' in title and 'Test output 5' not in title
   assert json.loads(context)['reply']=='Test output 5'
   # The branch handoff includes its inherited prefix as untrusted text.
   anchor,thread=db.execute("SELECT work,thread FROM conversation_entries JOIN work ON work.id=conversation_entries.work WHERE title='Please reformat'").fetchone()
   payload={'mode':'agent','run':False,'title':'Please reformat','includeSource':True,'sourceEntry':anchor,
            'sourceThread':thread,'requestId':str(uuid.uuid4())}
   result=page.request.post(origin+'/api/work',data=payload,headers={'Origin':origin})
   assert result.status==201
   reference=json.loads(db.execute('SELECT context FROM agent_options WHERE job=?',(result.json()['id'],)).fetchone()[0])
   assert reference['message']=='Please reformat'
   assert 'Test output 3' in reference['reply'] and 'Test output 4' in reference['reply']
   assert 'Test output 5' not in reference['reply'] and 'Prefer metric' not in reference['reply']
   payload.update(sourceThread=db.execute('SELECT parent FROM branch_points').fetchone()[0],requestId=str(uuid.uuid4()))
   assert page.request.post(origin+'/api/work',data=payload,headers={'Origin':origin}).status==404
   # A concurrent question is billed as a private turn. Neither the task
   # title nor its context, account preferences or earlier chat are forwarded.
   job=result.json()['id']
   attempt=int(time.time()*1000)
   db.execute("UPDATE work SET title='PRIVATE TASK TITLE' WHERE id=?",(job,))
   db.execute("INSERT INTO agent_jobs SELECT id,user,'running',?,? FROM work WHERE id=?",(attempt,attempt,job))
   db.execute('INSERT INTO task_controls(job,attempt) VALUES (?,?)',(job,attempt))
   db.commit()
   def ask(ref):
    return page.request.post(origin+'/api/private-chat',data={'turns':[],'expectedHandle':'fixturechat',
      'title':'Which steps happened?','taskQuestion':{'id':job,'attempt':ref},'requestId':str(uuid.uuid4())},headers={'Origin':origin})
   active=page.request.post(origin+'/api/agent/center',data={'view':'active','term':'no match'},headers={'Origin':origin}).json()
   assert not active['items'] and active['slots']['running']==1 and active['slots']['limit']==1
   saved=db.execute('SELECT COUNT(*) FROM work').fetchone()
   assert ask(attempt-1).status==409
   response=ask(attempt)
   assert response.status==201, response.text()
   assert response.json()['answer']=='Test output 6'
   assert 'Snapshot' in calls[-1][0]['content'] and 'running' in calls[-1][0]['content']
   assert all(x not in str(calls[-1]) for x in ['PRIVATE TASK TITLE','Prefer metric','Test output 3','Please reformat'])
   assert db.execute('SELECT COUNT(*) FROM work').fetchone()==saved
   assert db.execute('SELECT prompt,work_id,state FROM inference_uses ORDER BY rowid DESC LIMIT 1').fetchone()==('',None,'complete')
   db.execute('UPDATE creative_plans SET voice=0')
   db.commit()
   assert ask(attempt).status==403 and len(calls)==6
   assert not errors, errors
   browser.close()
 finally:
  app.terminate()
  app.wait(timeout=5)
  stub.shutdown()
