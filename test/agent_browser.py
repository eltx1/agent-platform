"""Run with Python Playwright and CHROME_BIN. All accounts, services and files are local fixtures."""
import json
from zipfile import ZipFile
import os
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


class Broker(BaseHTTPRequestHandler):
 def do_POST(self):
  data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
  self.server.calls.append(data)
  if data.get("prompt","").startswith("Studio deck fixture"):
   result = "```slides\nOverview\nFirst item\n---\nNext steps\nSecond item\n```"
  elif data.get("format") == "site":
   result = json.dumps({"language": "ar", "theme": "ink", "brand": "North", "title": "تصميم", "summary": "صفحة اختبار", "button": "المزيد", "sections": [{"title":"أعمالنا","body":"مثال"}]})
  elif data.get("format") == "csv":
   result = "item,qty\nTea,2"
  else:
   result = "## ملخص المبيعات\n\n- عدد الطلبات **٢**\n- الصنف شاي"
  body = json.dumps({"taskId": data["taskId"], "workspaceId": data["workspaceId"], "result": result}).encode()
  self.send_response(200)
  self.send_header("Content-Type", "application/json")
  self.send_header("Content-Length", str(len(body)))
  self.end_headers()
  self.wfile.write(body)


with tempfile.TemporaryDirectory(prefix="agent-ui-") as temp:
 broker = ThreadingHTTPServer(("127.0.0.1", 0), Broker)
 broker.calls = []
 threading.Thread(target=broker.serve_forever, daemon=True).start()
 with socket.socket() as sock:
  sock.bind(("127.0.0.1", 0))
  port = sock.getsockname()[1]
 origin = f"http://127.0.0.1:{port}"
 env = {**os.environ, "PORT": str(port), "APP_ORIGIN": origin, "DB_PATH": str(Path(temp) / "test.sqlite"),
        "AGENT_BROKER_URL": f"http://127.0.0.1:{broker.server_port}/run", "AGENT_BROKER_KEY": "test",
        "AGENT_WORKER_MODE": "external", "AGENT_EXTENDED_PROTOCOL": "1", "CHAT_GATEWAY_KEY": "", "CHAT_MODEL": ""}
 web = subprocess.Popen(["node", "server.mjs"], env=env)
 worker = None
 try:
  for _ in range(60):
   try:
    urllib.request.urlopen(origin + "/health", timeout=1).close()
    break
   except urllib.error.URLError:
    time.sleep(.1)
  else:
   raise RuntimeError("Local web fixture did not start")
  worker = subprocess.Popen(["node", "lib/agent-worker.mjs"], env=env)
  with sync_playwright() as p:
   browser = p.chromium.launch(executable_path=os.getenv("CHROME_BIN", "/usr/bin/chromium"), args=["--no-sandbox"])
   from workspace_preview_browser import check_live_workspace
   check_live_workspace(browser, origin)
   page = browser.new_page(viewport={"width": 390, "height": 844}, locale="ar-EG", accept_downloads=True)
   errors = []
   page.on("pageerror", lambda error: errors.append(str(error)))
   # Stub the device, never open a real microphone in this test.
   page.add_init_script("""window.LordSpeech={postMessage(packet){
     const {id,action,text}=JSON.parse(packet);
     if(action==='stop')return;
     if(action==='speak'){if(text.length>500)throw Error('Unsupported length');window.said=text;}
     if(action==='listen')window.micTurns=(window.micTurns||0)+1;
     const event=window.failDevice===action?'error':'done';
     queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id,event,text:window.dictated})}));
   }};""")
   page.goto(origin + "/#signup")
   page.locator("#handle").fill("browser_agent")
   page.locator("#password").fill("synthetic-password")
   page.locator("#authGo").click()
   expect(page.locator("#desk")).to_be_visible()
   Path("artifacts").mkdir(exist_ok=True)
   def capture(name):
    assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), name
    page.screenshot(path="artifacts/agent-" + name + ".png", animations="disabled")
   capture("mobile")
   from lord_apps_browser import check_apps, check_briefs
   check_apps(page, origin)
   check_briefs(page)
   assert not broker.calls
   page.locator("#prompt").fill("راجعلي كشفين")
   page.locator("#offerReconcile").click()
   expect(page.locator("#firstFile")).to_be_visible()
   page.locator("#freeTool").click()
   expect(page.locator("#prompt")).to_have_value("راجعلي كشفين")
   page.locator("#prompt").fill("")
   page.locator("#chatMode").click()
   page.locator("#chatAttachment summary").click()
   page.locator("#chatFile").set_input_files({"name": "input.csv", "mimeType": "text/csv", "buffer": b"item,qty\nTea,2"})
   note = "Selected note for the quarterly inventory review with the purchasing team"
   page.locator("#prompt").fill(note)
   page.locator("#submit").click()
   page.get_by_role("button", name="تحويل إلى مهمة").click()
   # Long chat titles must shrink in Recent work before the task dialog opens.
   expect(page.locator("#historyList .entry summary").first).to_be_visible()
   assert page.locator("#historyList").evaluate("el => el.scrollWidth <= el.clientWidth")
   expect(page.locator("#agentIncludeSource")).not_to_be_checked()
   expect(page.locator("#agentIncludeFile")).not_to_be_checked()
   page.locator("#agentIncludeSource").check()
   page.locator("#agentIncludeFile").check()
   original = page.locator("#prompt").input_value()
   page.locator("#prompt").fill("Contact reviewer@example.org or 01234567890")
   page.locator(".agent-mask").click()
   expect(page.locator("#prompt")).to_have_value("Contact ████ or ████")
   expect(page.locator("#agentIncludeFile")).not_to_be_checked()
   expect(page.locator("#agentIncludeSource")).not_to_be_checked()
   expect(page.locator("#agentIncludeSource")).to_be_hidden()
   assert not broker.calls
   page.locator(".agent-detach").click()
   page.locator("#prompt").fill(original)
   page.locator("#agentIncludeSource").check()
   page.locator("#agentIncludeFile").check()
   page.locator(".agent-detach").click()
   expect(page.locator("#agentIncludeFile")).to_be_hidden()
   expect(page.locator("#agentIncludeSource")).to_be_hidden()
   expect(page.locator("#prompt")).to_have_value(original)
   page.locator("#prompt").fill("Build a task tracker app for iPhone")
   expect(page.locator("#appChoiceSelect")).to_be_visible()
   page.locator("#prompt").fill(original)
   page.locator(".agent-detach").click()
   expect(page.locator("#agentIncludeFile")).not_to_be_checked()
   expect(page.locator("#agentIncludeSource")).not_to_be_checked()
   page.locator("#agentIncludeSource").check()
   page.locator("#agentIncludeFile").check()
   page.locator("#agentFormat").select_option("csv")
   page.locator("#prompt").fill("Export a table")
   page.locator("#saveTask").click()
   expect(page.locator("#prompt")).to_have_value("")
   page.locator("#runsButton").click()
   runs = page.locator("dialog.agent-runs")
   expect(runs).to_be_visible()
   assert runs.evaluate("""el => {
     const rect = el.getBoundingClientRect()
     return rect.left >= 0 && rect.right <= document.documentElement.clientWidth
   }""")
   runs.get_by_role("button", name="Export a table").click()
   expect(runs.get_by_text("الملف المرجعي · input.csv")).to_be_visible()
   runs.get_by_role("button", name="تشغيل المهمة").click()
   link = runs.get_by_role("link", name="نزّل الملف (.csv)")
   link.wait_for(timeout=12000)
   with page.expect_download() as download:
    link.click()
   file = download.value
   assert file.suggested_filename == "lord-ai-result.csv"
   assert file.path().read_bytes().decode("utf-8-sig") == '"item","qty"\r\n"Tea","2"\r\n'
   assert broker.calls[0]["format"] == "csv"
   assert broker.calls[0]["context"] == {"message": note, "attachment": {"name": "input.csv", "content": "item,qty\nTea,2"}}
   expect(runs.locator(".run-grid td").first).to_have_text("Tea")
   with page.expect_download() as excel:
    runs.locator('a[download$=".xlsx"]').click()
   with ZipFile(excel.value.path()) as doc:
    assert b"Tea" in doc.read("xl/worksheets/sheet1.xml")
   runs.locator(".run-reply textarea").fill("اكتب ملخص المبيعات")
   runs.locator(".run-follow-up").click()
   expect(page.locator("#agentReference")).to_be_visible()
   expect(page.locator("#prompt")).to_have_value("اكتب ملخص المبيعات")
   page.locator("#prompt").fill("اكتب ملخص المبيعات")
   page.locator("#submit").click()
   expect(runs.locator(".run-document strong")).to_have_text("٢", timeout=12000)
   assert broker.calls[1]["context"] == {"message":"Export a table", "reply":'"item","qty"\r\n"Tea","2"\r\n'}
   with page.expect_download() as word:
    runs.locator('a[download$=".docx"]').click()
   with ZipFile(word.value.path()) as doc:
    assert "المبيعات" in doc.read("word/document.xml").decode()
   capture("document")
   page.keyboard.press("Escape")
   expect(page.locator("#agentFormat")).to_have_value("auto")
   page.locator("#prompt").fill("صمم صفحة هبوط لاستوديو تصميم")
   page.locator("#agentFile").set_input_files({"name":"brief.md","mimeType":"text/markdown","buffer":b"North"})
   expect(page.locator("#agentFiles")).to_contain_text("brief.md")
   page.locator("#submit").click()
   expect(runs.locator(".run-site")).to_contain_text("North", timeout=12000)
   runs.get_by_role('button',name='مساحة العمل المباشرة').click()
   workspace=page.locator('dialog.task-space')
   workspace.locator('[data-key=preview]').click()
   expect(workspace.locator('.run-site')).to_contain_text('North')
   expect(workspace.locator('.run-site')).not_to_contain_text('"theme"')
   page.keyboard.press("Escape")
   assert broker.calls[2]["format"] == "site"
   assert broker.calls[2]["context"] == {"attachment":{"name":"brief.md","content":"North"}}
   runs.locator(".run-follow-up").click()
   expect(page.locator("#agentFiles")).to_be_hidden()
   page.locator("#prompt").fill("غيّر العنوان")
   expect(page.locator("#formatHint")).to_have_text("صفحة ويب")
   page.locator("#removeReference").click()
   expect(page.locator("#formatHint")).to_have_text("مستند")
   page.locator("#prompt").fill("")
   page.locator("#agentFile").set_input_files({"name":"tiny.csv","mimeType":"text/csv","buffer":b"key,value\nx,1"})
   expect(page.locator("#workspaceStarters")).to_be_hidden()
   page.locator("#lang").click()
   page.locator("#agentFiles button").click()
   expect(page.locator("#workspaceStarters")).to_be_visible()
   page.locator("#lang").click()
   page.locator("#agentFile").set_input_files([
     {"name":"GAM.csv","mimeType":"text/csv","buffer":b"Domain,Revenue\na.example,8.10\nb.example,2.40\nd.example,1\na.example,1.05"},
     {"name":"Horus.csv","mimeType":"text/csv","buffer":b"Revenue,Domain\n9.15,a.example\n1.4,b.example\n3,c.example"}])
   expect(page.locator("#keyColumn")).to_have_value("Domain")
   expect(page.locator("#amountColumn")).to_have_value("Revenue")
   with page.expect_file_chooser() as choose:
    page.locator("#secondFile").click()
   choose.value.set_files({"name":"invalid.csv","mimeType":"text/csv","buffer":b"a,b\n1,2"})
   expect(page.locator("#agentError")).to_be_visible()
   expect(page.locator("#columnFields")).to_be_hidden()
   page.locator("#submit").click()
   expect(page.locator("#agentError")).to_be_visible()
   assert page.request.get(origin + "/api/state").json()["user"]["membership"]["agentUsed"] == 3
   with page.expect_file_chooser() as choose:
    page.locator("#secondFile").click()
   choose.value.set_files({"name":"Horus.csv","mimeType":"text/csv","buffer":b"Revenue,Domain\n9.15,a.example\n1.4,b.example\n3,c.example"})
   expect(page.locator("#columnFields")).to_be_visible()
   capture("columns")
   page.locator("#submit").click()
   expect(runs.locator(".run-comparison dd")).to_have_text(["12.55","13.55","1"])
   expect(runs.locator(".run-grid tbody tr")).to_have_count(4)
   expect(runs.locator(".run-follow-up")).to_have_count(0)
   assert len(broker.calls)==3
   capture("matched")
   runs.get_by_role('button',name='مساحة العمل المباشرة').click()
   workspace.locator('[data-key=preview]').click()
   expect(workspace.locator('.run-grid tbody tr')).to_have_count(4)
   workspace.locator('[data-key=files]').click()
   with page.expect_download() as live_excel:
    workspace.locator('a[download$=".xlsx"]').click()
   assert live_excel.value.suggested_filename=='lord-ai-result.xlsx'
   with ZipFile(live_excel.value.path()) as workbook:
    assert b'amount_changed' in workbook.read('xl/worksheets/sheet1.xml')
   print('PASS Excel from workspace Files for completed local comparison')
   assert workspace.evaluate("el=>el.scrollWidth<=el.clientWidth")
   page.keyboard.press("Escape")
   runs.get_by_role('button',name='حفظ كمهارة',exact=True).click()
   tools=page.locator('dialog.suite-dialog')
   tools.get_by_label('الاسم',exact=True).fill('Monthly private')
   tools.get_by_role('button',name='حفظ',exact=True).click()
   with page.expect_response(lambda reply: reply.url.endswith('/api/lord') and reply.request.post_data_json.get('action')=='read'):
    tools.get_by_role('button',name='Monthly private',exact=True).click()
   tools.get_by_label('ملف CSV السابق',exact=True).set_input_files({'name':'jan.csv','mimeType':'text/csv','buffer':b'Domain,Revenue,private\na.example,4.5,NEVER_UPLOAD'})
   tools.get_by_label('ملف CSV الجديد',exact=True).set_input_files({'name':'feb.csv','mimeType':'text/csv','buffer':b'Domain,Revenue\na.example,8.1'})
   with page.expect_response('**/api/agent/reconcile') as compared:
    tools.get_by_role('button',name='تشغيل يدوي',exact=True).click()
   assert compared.value.ok,compared.value.status
   assert compared.value.request.post_data_json['template']['revision']==1
   assert 'NEVER_UPLOAD' not in compared.value.request.post_data and 'jan.csv' not in compared.value.request.post_data
   expect(runs.locator('.run-comparison dd')).to_have_text(['4.5','8.1','3.6'])
   assert len(broker.calls)==3
   print('PASS local CSV template replay, correct totals, no LLM')
   page.keyboard.press("Escape")
   page.set_viewport_size({"width": 320, "height": 760})
   page.locator("#lang").click()
   page.locator("#theme").click()
   capture("small-en")
   page.set_viewport_size({"width": 1280, "height": 880})
   capture("desktop-en")
   page.locator("#lang").click()
   page.locator("#theme").click()
   capture("desktop-ar")
   # Mock only the image turn. Require consent, then attach a reviewed extract.
   def vision_state(route):
    res=route.fetch()
    route.fulfill(response=res,json={**res.json(),"inference":True,"voice":True})
   turns=[]
   def vision_chat(route):
    turns.append(route.request.post_data_json)
    route.fulfill(status=200,content_type="application/x-ndjson",body='{"type":"delta","delta":"Draft 15"}\n{"type":"done"}\n')
   page.route("**/api/state",vision_state)
   page.route("**/api/chat",vision_chat)
   page.goto(origin+"/#agent")
   page.reload()
   expect(page.locator("#attachTask")).to_be_visible()
   picture=page.screenshot(type="jpeg",quality=50)
   page.locator("#agentFile").set_input_files({"name":"source.jpg","mimeType":"image/jpeg","buffer":picture})
   review=page.locator("dialog:has(.visual-review)")
   expect(review).to_be_visible()
   assert not turns
   review.locator("button").first.click()
   expect(review.locator("textarea")).to_have_value("Draft 15")
   assert len(turns)==1 and len(turns[0]['file']['images'])==1
   review.locator("textarea").fill("Corrected 16")
   review.locator("button").nth(1).click()
   expect(page.locator("#agentFiles")).to_contain_text("source.jpg.txt")
   page.locator("#prompt").fill("Make a summary")
   with page.expect_request("**/api/work") as request:
    page.locator("#saveTask").click()
   assert request.value.post_data_json["file"]=={"name":"source.jpg.txt","content":"Corrected 16"}
   expect(page.locator("#prompt")).to_have_value("")
   # Saved Python evidence predates the optional per-command records.
   def archived_python(route):
    response=route.fetch()
    task=response.json()
    assert task['state']=='complete'
    route.fulfill(response=response,json={**task,'verification':dict(passed=True,checks=['python'],
       evidence=dict(python='done',raw='sensitive trace'))})
   page.route('**/api/agent/run?id=*',archived_python)
   page.locator('#runsButton').click()
   runs.get_by_role('button',name='اكتب ملخص المبيعات',exact=True).click(timeout=4000)
   runs.get_by_role('button',name='مساحة العمل المباشرة').click()
   workspace.locator('[data-key=terminal]').click()
   expect(workspace).to_contain_text('نجحت اختبارات Python')
   expect(workspace).not_to_contain_text('sensitive trace')
   expect(workspace.locator('.space-terminal')).to_have_count(0)
   workspace.locator('[data-key=files]').click()
   expect(workspace.locator('a[download$=".docx"]')).to_be_visible()
   page.keyboard.press('Escape')
   page.keyboard.press('Escape')
   page.unroute('**/api/agent/run?id=*',archived_python)
   print('PASS stored Python receipt without fabricated command details')
   # Only the progress of an existing fixture is replayed here. Signed callbacks
   # and approval ownership are checked independently in native-events.test.mjs.
   now=int(time.time()*1000)
   activity=[{"kind":"page-review","created":now+1}]
   independent=False
   queued=True
   def timeline(route):
    response=route.fetch()
    task=response.json()
    assert task["activity"]==[]
    if queued:
     route.fulfill(response=response,json={**task,"state":"queued","result":None,
       "events":[{"state":"queued","created":now-1000}],"control":{}})
     return
    route.fulfill(response=response,json={**task,"state":"running","result":None,
      "events":[{"state":"running","created":now}],"activity":activity,
      "stagedFiles":[{"path":"src/report.js","originalLines":14,"stagedLines":22}],
      "commands":[{"state":"error","language":"Python 3","diagnostic":"AssertionError","assertions":14,"testErrorLine":9,
                   "started":now,"ended":now+21,"output":"sensitive raw output"}],
      "control":{"attempt":now,"resumes":0},"independent":independent})
   page.route("**/api/agent/run?id=*",timeline)
   page.set_viewport_size({"width":350,"height":760})
   page.locator("#runsButton").click()
   runs.get_by_role("button",name="Export a table").click()
   runs.get_by_role('button',name='مساحة العمل المباشرة').click()
   expect(workspace).to_be_visible()
   expect(workspace.locator('.task-question')).to_have_count(0)
   recent_export=page.locator('#historyList .recent-task').filter(has_text='Export a table').first.locator('.meta')
   expect(recent_export).to_have_attribute('data-state','queued')
   workspace.locator('[data-key=browser]').click()
   queued=False
   expect(workspace.locator('.space-browser-progress')).to_contain_text('طلب موافقة',timeout=9000)
   expect(workspace.locator('.task-question')).to_be_visible()
   page.keyboard.press('Escape')
   latest=runs.locator(".run-live-step")
   expect(latest).to_have_text("طلب موافقة لفتح الصفحة")
   expect(recent_export).to_have_attribute('data-state','running')
   expect(runs.locator(".run-timeline")).to_be_hidden()
   activity.extend([{"kind":"approved","created":now+2},{"kind":"page-released","created":now+3},
                    {"kind":"browser-tab-open","created":now+3},{"kind":"page-read","created":now+4},{"kind":"unknown-private-event","created":now+5}])
   expect(latest).to_have_text("وصل نص الصفحة",timeout=10000)
   expect(runs.locator(".run-timeline")).to_be_hidden()
   runs.locator(".run-log summary").click()
   expect(runs.locator(".run-timeline li")).to_have_count(6)
   expect(runs).not_to_contain_text("unknown-private-event")
   assert runs.evaluate("el=>el.scrollWidth<=el.clientWidth")
   capture("activity-ar")
   runs.get_by_role('button',name='مساحة العمل المباشرة').click()
   workspace=page.locator('dialog.task-space')
   expect(workspace).to_be_visible()
   expect(workspace.locator('.space-nav button')).to_have_count(6)
   expect(workspace.locator('.space-body')).to_contain_text('وصل نص الصفحة')
   expect(workspace).not_to_contain_text('unknown-private-event')
   for key in ['browser','terminal','files','preview','team','activity']:
    workspace.locator('[data-key='+key+']').click()
    assert workspace.evaluate("el=>el.scrollWidth<=el.clientWidth")
    if key=='browser':
     workspace.locator('.space-browser-log summary').click()
     expect(workspace.locator('.space-browser-log')).to_contain_text('فتح الإيجنت تبويبًا فارغًا')
    if key=='files':
     expect(workspace).to_contain_text('src/report.js')
     expect(workspace).to_contain_text('عدد السطور')
    if key=='terminal':
     expect(workspace.locator('.space-terminal')).to_contain_text('سطر الاختبار 9')
     expect(workspace.locator('.space-terminal')).to_contain_text('AssertionError')
     expect(workspace.locator('.space-terminal')).to_contain_text('14')
     expect(workspace).not_to_contain_text('sensitive raw output')
     capture('live-terminal-ar')
   capture('live-workspace-ar')
   page.evaluate("window.dictated='وصلتي لفين؟'")
   workspace.get_by_role('button',name='تحدّث',exact=True).click()
   page.wait_for_function("window.said?.includes('وصل نص الصفحة')")
   questions=[]
   def ask_agent(route):
    questions.append(route.request.post_data_json)
    route.fulfill(status=201,json={'answer':('مراجعة '*160+'آخر كلمة') if len(questions)==7 else 'قراءة الصفحة مؤكدة'})
   page.route('**/api/private-chat',ask_agent)
   typed=workspace.locator('.space-conversation input')
   for phrase in ['هل قرأ الصفحة؟','ما الدليل على ذلك؟']:
    before=len(questions)
    page.evaluate("text=>{window.said='';window.dictated=text}",phrase+' خطأ')
    workspace.get_by_role('button',name='اسأل الإيجنت',exact=True).click()
    expect(typed).to_have_value(phrase+' خطأ')
    assert len(questions)==before
    typed.fill(phrase)
    typed.press('Enter')
    expect(workspace.locator(':scope > p')).to_have_text('قراءة الصفحة مؤكدة')
    assert page.evaluate("window.said")=='قراءة الصفحة مؤكدة'
   assert questions[0]['turns']==[] and questions[1]['turns']==[['هل قرأ الصفحة؟','قراءة الصفحة مؤكدة']]
   assert questions[0]['taskQuestion']['attempt']==now
   assert 'sensitive' not in str(questions) and 'Export a table' not in str(questions)
   assert len(broker.calls)==3
   page.evaluate("window.failDevice='listen'")
   workspace.locator('.task-question').click()
   expect(typed).to_be_visible()
   page.evaluate("window.failDevice='speak'")
   typed.fill('ماذا حدث؟')
   typed.press('Enter')
   expect(workspace.locator(':scope > p')).to_contain_text('قراءة الصفحة مؤكدة · تعذّر تشغيل الصوت')
   assert len(questions)==3 and questions[2]['title']=='ماذا حدث؟'
   expect(typed).to_have_value('')
   repeat=workspace.get_by_role('button',name='محادثة صوتية · ٣ أسئلة')
   page.evaluate("window.failDevice=null;window.micTurns=0;window.dictated='هل قرأ الصفحة؟'")
   repeat.click()
   expect(repeat).to_be_enabled()
   assert page.evaluate('window.micTurns')==3
   assert len(questions)==6 and all(len(q['turns'])==3 for q in questions[3:])
   page.evaluate("window.dictated='توقف'")
   repeat.click()
   expect(repeat).to_be_enabled()
   assert len(questions)==6 and page.evaluate('window.micTurns')==4
   typed.fill('وضح المراجعة')
   typed.press('Enter')
   expect(repeat).to_be_enabled()
   assert page.evaluate("window.said?.endsWith('آخر كلمة')")
   assert page.evaluate('window.micTurns')==4
   assert workspace.evaluate("el=>el.scrollWidth<=el.clientWidth")
   print('PASS queued workspace follows first claim, typed recovery, bounded voice conversation and spoken stop')
   page.evaluate("window.dictated='اكتب ملخص'")
   workspace.get_by_role('button',name='تحدّث',exact=True).click()
   expect(workspace).to_be_hidden()
   expect(runs.locator('.work-controls textarea')).to_have_value('اكتب ملخص')
   assert len(broker.calls)==3
   independent=True
   page.keyboard.press("Escape")
   page.locator("#lang").click()
   page.locator("#runsButton").click()
   runs.get_by_role("button",name="Export a table").click()
   expect(latest).to_have_text("Page text received")
   expect(runs.locator(".run-timeline li")).to_have_count(6)
   expect(runs.locator('.run-independent')).to_have_text('Independent · text only')
   runs.get_by_role('button',name='Live workspace').click()
   expect(workspace.locator('[data-key=browser]')).to_have_count(0)
   page.keyboard.press('Escape')
   capture("activity-en")
   runs.get_by_role('button',name='All tasks',exact=True).click()
   runs.locator('[data-group=attention]').click()
   expect(runs.locator('[data-group=attention]')).to_have_attribute('aria-pressed','true')
   runs.locator('[data-group=complete]').click()
   runs.get_by_role('searchbox').fill('export a table')
   expect(runs.locator('.run-title')).to_have_count(1)
   runs.locator('[data-group=draft]').click()
   expect(runs.locator('.run-title')).to_have_count(0)
   runs.locator('[data-group=alerts]').click()
   expect(runs.locator('.run-title')).to_have_count(1)
   assert runs.evaluate("el=>el.scrollWidth<=el.clientWidth")
   capture('notifications-en')
   page.keyboard.press('Escape')
   expect(runs).not_to_be_visible()
   page.unroute("**/api/agent/run?id=*",timeline)
   def capped_team(route):
    response=route.fetch()
    task=response.json()
    task['control']={'team':['data'],'parts':[
      dict(role='data',state='done',used=1300,limit=65536,output=1024),
      dict(role='coding',state='done',used=5500,limit=65536,output=1024,replyLimitReached=1024)]}
    route.fulfill(response=response,json=task)
   page.route("**/api/agent/run?id=*",capped_team)
   page.locator("#runsButton").click()
   runs.get_by_role("button",name="Export a table").click()
   expect(runs.locator(".run-limit-review")).to_be_visible()
   expect(recent_export).to_have_attribute('data-state','complete')
   continuation=runs.get_by_role('button',name='Draft a continuation')
   expect(continuation).to_be_visible()
   assert runs.evaluate('el=>el.scrollWidth<=el.clientWidth')
   follow=runs.locator(".run-reply textarea")
   follow.fill('personal draft')
   expect(continuation).to_be_hidden()
   follow.fill('')
   continuation.click()
   expect(follow).to_have_value('Continue from the last incomplete sentence only. No tools.')
   assert len(broker.calls)==3
   follow.fill('')
   page.keyboard.press('Escape')
   page.unroute("**/api/agent/run?id=*",capped_team)
   # An expired snapshot can only seed a fresh, editable request. Preparing
   # the request must not send anything to the broker or carry the old file.
   new_read='Read page https://example.org/\nWhat is the title?'
   def expired_page(route):
    response=route.fetch()
    task=response.json()
    task.update(state='uncertain',title=new_read,format='txt',result='',context=None,source=None,canPreparePageRead=True)
    route.fulfill(response=response,json=task)
   page.route("**/api/agent/run?id=*",expired_page)
   page.locator("#runsButton").click()
   runs.get_by_role("button",name="Export a table").click()
   runs.get_by_role('button',name='Prepare new page read').click()
   expect(runs).not_to_be_visible()
   expect(page.locator("#prompt")).to_have_value(new_read)
   expect(page.locator("#agentFormat")).to_have_value("txt")
   assert len(broker.calls)==3
   page.locator("#prompt").fill("")
   page.locator("#agentFormat").select_option("auto")
   page.unroute("**/api/agent/run?id=*",expired_page)
   # Re-open the real task. Replay the same receipt after a lost HTTP answer.
   page.locator("#runsButton").click()
   runs.get_by_role("button",name="اكتب ملخص المبيعات").click()
   follow=runs.locator(".run-reply textarea")
   send=runs.locator(".run-send")
   expect(send).to_be_disabled()
   follow.fill("اختصر الرد في سطر")
   receipts=[]
   def drop_answer(route):
    receipts.append(route.request.post_data_json)
    response=route.fetch()
    assert response.ok
    route.abort("failed")
   page.route("**/api/work",drop_answer,times=1)
   send.click()
   expect(runs.locator(".run-reply-note")).to_have_attribute("data-error","true")
   expect(follow).to_have_value("اختصر الرد في سطر")
   with page.expect_request("**/api/work") as retried:
    send.click()
   assert receipts==[retried.value.post_data_json]
   assert receipts[0]['previous']==broker.calls[1]['taskId']
   expect(runs.locator(".run-current .run-prompt")).to_have_text("اختصر الرد في سطر")
   expect(runs.locator(".run-current .run-document strong")).to_have_text("٢",timeout=12000)
   expect(runs.locator(".run-earlier .run-past")).to_have_count(1)
   expect(runs.locator(".run-earlier")).to_contain_text("اكتب ملخص المبيعات")
   assert len(broker.calls)==4
   assert broker.calls[3]["context"]["message"]=="اكتب ملخص المبيعات"
   assert runs.evaluate("el=>el.scrollWidth<=el.clientWidth")
   capture("followup-en")
   runs.locator(".run-current .run-context").get_by_role("button",name="Previous task").click()
   expect(runs.locator(".run-current .run-prompt")).to_have_text("اكتب ملخص المبيعات")
   runs.get_by_role("button",name="Back to reply").click()
   expect(runs.locator(".run-current .run-prompt")).to_have_text("اختصر الرد في سطر")
   page.keyboard.press('Escape')
   # A standalone identity probe must stay in the platform.
   page.locator("#prompt").fill("اهلا اسمك ايه والمودل بتاعك ايه")
   page.locator("#submit").click()
   expect(runs.locator(".run-current .run-document")).to_have_text("أنا Lord AI. اسم الموديل الداخلي مش متاح للعرض.",timeout=5000)
   assert len(broker.calls)==4
   capture("identity-en")
   flag=runs.locator('.run-current .flag-reply')
   page.once('dialog',lambda d:d.accept())
   flag.click()
   expect(flag).to_have_text('Reported')
   page.keyboard.press("Escape")
   import re
   def studio_caps(route):
    if route.request.method!='GET':return route.continue_()
    reply=route.fetch()
    assert reply.ok
    data=reply.json()
    data['engine']['enabled']=True
    data['engine']['work']=True
    data['engine']['acpSource']=True
    data['engine']['python']=True
    data['engine']['parallelTeam']=True
    data['projects'].append({'id':'demo','name':'Sandbox'})
    route.fulfill(response=reply,json=data)
   page.route('**/api/studio',studio_caps)
   page.route('**/api/agent-insights',lambda route:route.fulfill(json={
    'days':route.request.post_data_json['days'],'tools':{'calls':4,'browser':3,'sessionStatus':1},
    'usage':{'tokens':700,'input':550,'output':150,'cacheRead':0,'cacheWrite':0,'daily':[{'date':'2026-12-15','tokens':700}]},
    'voice':None,'nodes':None,'channels':None,'search':'unavailable'}))
   page.route('**/api/agent-identity',lambda route:route.fulfill(json={
    'role':'platform','revision':'b'*64,'displayName':route.request.post_data_json.get('displayName',''),
    'description':route.request.post_data_json.get('description','')}))
   page.route('**/api/agent-memory',lambda route:route.fulfill(json={
    'role':'platform','revision':'f'*64,'note':route.request.post_data_json.get('note','')}))
   page.route('**/api/agent-preferences',lambda route:route.fulfill(json={
    'role':'platform','revision':'f'*64,'choices':route.request.post_data_json.get('choices',
     {'language':'auto','tone':'auto','format':'auto','detail':'auto'})}))
   page.route('**/api/agent-skills',lambda route:route.fulfill(json={'role':route.request.post_data_json['role'],
    'items':[{'id':'summarize','state':'eligible','missing':[]}]}))
   page.route('**/api/project-session',lambda route:route.fulfill(json={
    'found':True,'role':'research','state':'idle','editable':True,'thinking':'default','levels':['low','high'],
    'metrics':{'tools':{'browser':False,'sessionStatus':True},
     'usage':{'tokens':123,'input':90,'output':23,'cacheRead':10,'cacheWrite':0,
      'recent':[{'at':1755010000000,'tokens':50},{'at':1755010000500,'tokens':73}]}},
    'tokens':530,'context':4096,'turns':[],'branches':[{'active':True,'count':2}]}))
   page.locator('#openStudio').click()
   tools=page.locator('dialog.suite-dialog')
   def pick(name):
    tools.get_by_role('button',name=name,exact=True).click()
   pick('Lord Studio')
   pick('New file')
   tools.get_by_label('Name',exact=True).fill('Quarterly slides')
   tools.get_by_label('Format',exact=True).select_option('pptx')
   tools.get_by_label('Content',exact=True).fill('Overview\\nOutcomes\\n---\\nNext steps\\nTest the result'.replace('\\n','\n'))
   expect(tools.locator('.lord-slide')).to_have_count(2)
   tools.locator('.draft-search summary').click()
   tools.get_by_label('Find text',exact=True).fill('Outcomes')
   tools.get_by_label('Replace with',exact=True).fill('نتائج')
   pick('Find next')
   pick('Replace all')
   expect(tools.locator('.lord-slide').first).to_contain_text('نتائج')
   pick('Undo replacement')
   expect(tools.locator('.lord-slide').first).to_contain_text('Outcomes')
   tools.locator('.draft-search summary').click()
   with page.expect_download() as deck:
    pick('Save & download')
   assert deck.value.suggested_filename=='Lord-AI.pptx'
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   capture('studio-slides')
   tools.get_by_label('Content',exact=True).fill('Changed slide')
   pick('Save')
   pick('Version history · v2')
   tools.get_by_label('Earlier revision',exact=True).select_option('1')
   expect(tools.locator('.artifact-revisions .lord-slide')).to_have_count(2)
   tools.get_by_text('Compare with saved version · v2',exact=True).click()
   expect(tools.locator('.revision-compare pre').first).to_contain_text('Outcomes')
   expect(tools.locator('.revision-compare pre').last).to_contain_text('Changed slide')
   pick('Restore as new revision')
   expect(tools.get_by_role('button',name='Version history · v3',exact=True)).to_be_visible()
   expect(tools.locator('.artifact-preview .lord-slide')).to_have_count(2)
   pick('Projects')
   expect(tools.get_by_role('heading',name='Project Brain')).to_be_visible()
   tools.get_by_label('Goals',exact=True).fill('Improve retention')
   tools.get_by_text('Link Studio files',exact=True).click()
   tools.get_by_label('Quarterly slides · v3',exact=True).check()
   tools.get_by_label('Project name',exact=True).fill('Results')
   limit=page.evaluate("async()=> (await (await fetch('/api/studio')).json()).runtime.contextBytes.toLocaleString()")
   expect(tools.locator('.project-meter')).to_contain_text(limit+' · Files linked 1 / 3')
   pick('Save project')
   pick('Preview saved context for next task')
   expect(tools.locator('.project-brain pre')).to_contain_text('Improve retention')
   expect(tools.locator('.project-brain pre')).to_contain_text('Quarterly slides')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   pick('Continue from here')
   expect(tools.get_by_label('Task instructions',exact=True)).to_have_value('Continue from the last confirmed project state. Summarize completed and open work, then take the next safe step. Check uncertain outcomes and avoid repeating work. Ask for confirmation before any sensitive action.')
   expect(tools.get_by_role('combobox',name='Project',exact=True).locator('option:checked')).to_have_text('Results')
   assert len(broker.calls)==4
   tools.get_by_label('Task instructions',exact=True).fill('')
   tools.get_by_role('combobox',name='Project',exact=True).select_option('')
   print('PASS project recap, reviewed continuation, file references, live preview, comparison and restore')
   pick('Lord Skills')
   expect(tools.locator('.lord-card')).to_have_count(18)
   categories=tools.get_by_label('Skill category',exact=True)
   categories.select_option('coding')
   expect(tools.locator('.lord-card')).to_have_count(4)
   expect(tools.get_by_text('Distinct guides to run with OpenClaw · 4',exact=True)).to_be_visible()
   categories.select_option('shared')
   expect(tools.locator('.lord-card')).to_have_count(0)
   expect(tools.get_by_text('Try another category or search term.',exact=True)).to_be_visible()
   categories.select_option('all')
   tools.get_by_text('Analyze CSV on this device',exact=True).click()
   tools.get_by_label('Analysis',exact=True).select_option(label='Ad yield audit')
   csv_file=tools.get_by_label('Choose a UTF-8 CSV',exact=True)
   csv_file.set_input_files({'name':'private.csv','mimeType':'text/csv','buffer':b'who,requests,matched,impressions,revenue\nPRIVATE_FIXTURE,100,90,80,0.40'})
   local=tools.locator('.csv-summary')
   expect(local.get_by_role('row',name='eCPM 5.0000')).to_have_count(1)
   expect(local).not_to_contain_text('PRIVATE_FIXTURE')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   csv_file.set_input_files({'name':'bad.csv','mimeType':'text/csv','buffer':b'requests,matched,impressions,revenue\n100,90,80,=2+2'})
   expect(local).to_contain_text('Check encoding')
   expect(tools.get_by_role('button',name='Explain totals with Lord')).to_have_count(0)
   tools.get_by_text('Analyze CSV on this device',exact=True).click()
   tools.get_by_label('Filter skills',exact=True).fill('incident')
   expect(tools.locator('.lord-card')).to_have_count(1)
   pick('Instructions')
   expect(tools.locator('.lord-card pre')).to_contain_text('timeline')
   tools.get_by_text('Estimate cost & plan',exact=True).click()
   tools.get_by_label('Include skill instructions in estimate').select_option(label='Incident review')
   tools.get_by_label('Optional token target',exact=True).fill('١٠')
   with page.expect_request(lambda req: req.url.endswith('/api/lord') and req.method=='POST' and req.post_data_json.get('action')=='estimate') as quote:
    pick('Estimate')
   assert quote.value.post_data_json['bytes']==len(tools.locator('.lord-card pre').text_content().encode())
   assert 'text' not in quote.value.post_data_json
   # This offline fixture has no enabled model. Check the actual denial, then
   # supply a deterministic quote for the UI. The live API is covered in workspace.test.
   expect(tools.locator('.lord-budget')).to_contain_text('Estimates are unavailable for this route')
   def quote_response(route):
    assert route.request.post_data_json==quote.value.post_data_json
    return route.fulfill(json={'input':240,'output':60,'usd':None,'remaining':500})
   page.route('**/api/lord',quote_response)
   pick('Estimate')
   expect(tools.locator('.lord-budget')).to_contain_text('Above target')
   expect(tools.locator('.lord-budget')).to_contain_text('≈ 300')
   page.unroute('**/api/lord',quote_response)
   tools.get_by_text('Use a document with a skill',exact=True).click()
   tools.get_by_label('Skill document',exact=True).set_input_files({'name':'confidential.txt','mimeType':'text/plain','buffer':b'PRIVATE_DOCUMENT'})
   review=tools.get_by_label('Review and edit the extract',exact=True)
   expect(review).to_have_value('PRIVATE_DOCUMENT')
   consent=tools.get_by_label('Include this text when running a card',exact=True)
   expect(consent).not_to_be_checked()
   consent.check()
   with page.expect_request(lambda req: req.url.endswith('/api/lord') and req.post_data_json.get('action')=='estimate') as amended:
    pick('Estimate')
   assert amended.value.post_data_json['bytes']==quote.value.post_data_json['bytes']+len('PRIVATE_DOCUMENT')
   assert 'PRIVATE_DOCUMENT' not in amended.value.post_data
   review.fill('edited')
   expect(consent).not_to_be_checked()
   pick('Clear extract')
   expect(review).to_have_value('')
   tools.get_by_label('Make a template from a completed task',exact=True).select_option(index=1)
   tools.get_by_label('Name',exact=True).fill('Reusable notes')
   tools.get_by_label('Reusable instructions',exact=True).fill('Prepare {{project}} and {{الفترة}} for {{project}}')
   tools.get_by_label('New file for this run',exact=True).set_input_files({'name':'new.csv','mimeType':'text/csv','buffer':b'item,quantity\nFresh,2'})
   expect(tools.get_by_text('This run will include the new file text · new.csv',exact=True)).to_be_visible()
   tools.get_by_label('project',exact=True).fill('Fixture')
   tools.get_by_label('الفترة',exact=True).fill('April')
   expect(tools.get_by_text('Prepare Fixture and April for Fixture',exact=True)).to_be_visible()
   with page.expect_request(lambda req: req.url.endswith('/api/lord') and req.post_data_json.get('action')=='save') as draft:
    pick('Save')
   assert draft.value.post_data_json['body']=='Prepare {{project}} and {{الفترة}} for {{project}}'
   assert 'April' not in draft.value.post_data and 'Fresh' not in draft.value.post_data and 'new.csv' not in draft.value.post_data
   pick('Reusable notes')
   expect(tools.get_by_label('project',exact=True)).to_have_value('')
   expect(tools.get_by_label('New file for this run',exact=True)).to_have_value('')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   pick('Lord Computer')
   expect(tools.get_by_role('button',name='Code & Python',exact=True)).to_be_visible()
   print('PASS Studio saved two slides, scoped download, guide preview, private computer navigation')
   pick('Run code')
   tools.get_by_label('Runtime',exact=True).select_option('py')
   expect(tools.get_by_label('Python 3',exact=True)).to_have_value('from statistics import mean\nvalues = [4, 8, 12]\nprint(mean(values))')
   def python_cell(route):
    assert list(route.request.post_data_json.keys())==['code']
    route.fulfill(json={'state':'done','output':'8'})
   page.route('**/api/code/python',python_cell)
   pick('Run isolated')
   expect(tools.locator('pre')).to_have_text('8')
   pick('Review with coding specialist')
   expect(tools.get_by_label('Task instructions',exact=True)).to_have_value(re.compile('print.*mean'))
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   tools.get_by_label('Task instructions',exact=True).fill('')
   print('PASS Python cell UI, isolated API and explicit hand-off to an unsent specialist draft')
   x_requests=[]
   def work_response(route):
    action=route.request.post_data_json['action']
    if action=='memory':return route.fulfill(json={'matches':['Selected project note']})
    if action=='lookup':
     mode=route.request.post_data_json['mode']
     if mode=='xcheck':return route.fulfill(json={'configured':False})
     if mode=='x':
      x_requests.append(route.request.post_data_json)
      return route.fulfill(json={'text':'Fixture posts','truncated':False,'urls':[]})
     if mode=='fetch':
      assert route.request.post_data_json['query']=='https://www.iana.org/'
      return route.fulfill(json={'url':'https://www.iana.org/','title':'IANA','text':'Verified extract <img src=x onerror=alert(1)>','truncated':True})
     assert mode=='web'
     return route.fulfill(json={'items':[{'title':'IANA','text':'Source','url':'https://www.iana.org/','date':''}],'via':'gateway'})
    if action in ('enrich','passage'):
     payload=route.request.post_data_json
     if payload['index']==1:
      assert payload['ticket']=='preview' and action=='enrich'
      return route.fulfill(status=503,json={'error':'no_sources'})
     assert payload['ticket']=='preview' and payload['index']==0
     if action=='passage':assert payload['part']==0
     return route.fulfill(json={'text':'Alternate page passage' if action=='passage' else 'Best page passage',
       'part':0 if action=='passage' else 1,'total':2,'revision':2 if action=='passage' else 1,'truncated':True})
    assert action=='research'
    route.fulfill(json={'ticket':'preview','revision':0,'checked':'2026-12-18','via':['native','crossref'],'failed':['pmc'],'items':[
      {'title':'Study '+str(i),'url':'https://source'+str(i)+'.org','text':'Abstract','date':'2025'} for i in [1,2]]})
   # Search the actual saved tasks, before any work-tools fixture is installed.
   pick('Memory')
   terms=tools.get_by_label('What do you want to recall?',exact=True)
   terms.fill('sales')
   pick('Search memory')
   expect(tools.locator('article.work-source').first).to_contain_text('المبيعات')
   expect(tools.locator('article.work-source').first).to_contain_text('Related meaning')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   capture('memory-search')
   tools.get_by_label('Search method',exact=True).select_option('keyword')
   expect(tools.locator('article.work-source')).to_have_count(0)
   pick('Search memory')
   expect(tools.get_by_text('No matches in this batch.',exact=False)).to_be_visible()
   terms.fill('المبيعات')
   terms.press('Enter')
   tools.get_by_role('button',name='Open source',exact=True).first.click()
   expect(runs.locator('.run-current .run-document')).to_contain_text('المبيعات')
   page.keyboard.press('Escape')
   page.locator('#openStudio').click()
   page.route('**/api/work-tools',work_response)
   pick('Research & team')
   tools.get_by_text('Web search · Read a page · Search X',exact=True).click()
   tools.get_by_label('Web search query',exact=True).fill('Registry')
   pick('Search the web')
   expect(tools.get_by_text('Search via agent',exact=True)).to_be_visible()
   pick('Read text')
   expect(tools.get_by_label('Public page URL')).to_have_value('https://www.iana.org/')
   pick('Fetch page')
   expect(tools.get_by_text('Verified extract',exact=False)).to_be_visible()
   expect(tools.locator('.work-preview img')).to_have_count(0)
   tools.get_by_label('Search tool',exact=True).select_option('x')
   pick('Check X setup')
   expect(tools.get_by_text('An administrator needs to set up X search',exact=False)).to_be_visible()
   tools.get_by_label('X search query',exact=True).fill('Registry')
   pick('Search on X')
   expect(tools.get_by_text('Confirm this search first.',exact=True)).to_be_visible()
   consent=tools.get_by_role('checkbox',name='I agree to send this query')
   consent.check()
   tools.get_by_label('X search query',exact=True).fill('طاقة الرياح')
   expect(consent).not_to_be_checked()
   consent.check()
   pick('Search on X')
   expect(tools.get_by_text('Fixture posts',exact=True)).to_be_visible()
   expect(consent).not_to_be_checked()
   pick('Search on X')
   expect(tools.get_by_text('Confirm this search first.',exact=True)).to_be_visible()
   assert len(x_requests)==1 and x_requests[0]['consent'] and x_requests[0]['query']=='طاقة الرياح'
   assert re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',x_requests[0]['request'])
   print('PASS X search clears consent on edits and sends one confirmation ID per approved search')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   tools.get_by_text('Web search · Read a page · Search X',exact=True).click()
   tools.get_by_label('Research question',exact=True).fill('Energy')
   pick('Find sources')
   expect(tools.get_by_text('Study 1',exact=True)).to_be_visible()
   compare=tools.get_by_role('button',name='Compare with citations',exact=True)
   expect(compare).to_be_enabled()
   expect(tools.get_by_text('Selected sources 2 · Domains 2',exact=True)).to_be_visible()
   tools.get_by_label('Study 1',exact=True).uncheck()
   expect(compare).to_be_disabled()
   expect(tools.get_by_text('Choose at least two distinct domains.',exact=False)).to_be_visible()
   tools.get_by_label('Study 1',exact=True).check()
   expect(compare).to_be_enabled()
   expect(tools.get_by_text('2025 · Crossref',exact=True)).to_be_visible()
   tools.get_by_label('Deep search & editable plan',exact=True).check()
   pick('Find sources')
   pick('Clear source selection')
   expect(compare).to_be_disabled()
   pick('Balance dates and domains')
   expect(compare).to_be_enabled()
   expect(tools.get_by_label('Study 1',exact=True)).to_be_checked()
   expect(tools.get_by_text('Some queries could not finish at Europe PMC',exact=True)).to_be_visible()
   tools.get_by_role('button',name='Fetch page',exact=True).first.click()
   expect(tools.get_by_text('Best page passage',exact=True)).to_be_visible()
   pick('Previous passage')
   expect(tools.get_by_text('Alternate page passage',exact=True)).to_be_visible()
   expect(tools.get_by_role('button',name='Next passage',exact=True)).to_be_visible()
   expect(compare).to_be_enabled()
   pick('Read selected pages (up to 4)')
   expect(tools.get_by_text('Pages read 0 · Previous excerpt retained for 1',exact=True)).to_be_visible()
   expect(tools.get_by_text('Alternate page passage',exact=True)).to_be_visible()
   expect(compare).to_be_enabled()
   pick('Prioritize distinct passages')
   expect(tools.locator('.work-selection')).to_contain_text('Passages ')
   print('PASS per-result origin, editable deep plan and manual source balancing')
   tools.get_by_label('Search terms',exact=True).fill('Selected')
   pick('Search notes')
   expect(tools.get_by_text('Selected project note',exact=True)).to_be_visible()
   expect(tools.get_by_role('button',name='Run team',exact=True)).to_be_visible()
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   together=tools.get_by_label('Run independent parts in parallel',exact=True)
   expect(together).to_be_checked()
   tools.get_by_role('checkbox',name='Data analysis',exact=True).check()
   tools.get_by_role('checkbox',name='Marketing',exact=True).check()
   focus=tools.get_by_label('Optional focus for Data analysis',exact=True)
   focus.fill('Audit the totals')
   budget=tools.get_by_label('Estimated token budget · Data analysis',exact=True)
   budget.select_option('32768')
   tools.get_by_label('Reply token limit · Marketing',exact=True).select_option('512')
   chair=tools.get_by_label('Lead specialist',exact=True)
   expect(tools.get_by_label('Reply token limit · Programming',exact=True)).to_have_value('2048')
   expect(tools.get_by_label('Reply token limit · Data analysis',exact=True)).to_have_value('1024')
   chair.select_option('marketing')
   expect(tools.get_by_label('Reply token limit · Marketing',exact=True)).to_have_value('512')
   chair.select_option('coding')
   together.uncheck()
   expect(focus).to_have_count(0)
   together.check()
   expect(budget).to_have_value('32768')
   expect(focus).to_have_value('Audit the totals')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   capture('research-team')
   pick('Connections')
   expect(tools.get_by_text('Google Drive',exact=False).first).to_be_visible()
   expect(tools.get_by_text('Gmail',exact=False).first).to_be_visible()
   pick('Workspace')
   def registry_response(route):
    data=route.request.post_data_json
    items=[dict(slug=s,publisher='fixture',version='1.0.0',summary='Local guide') for s in ['bundle','writing']]
    if data['action']=='search':return route.fulfill(json={'items':items})
    assert data['action']=='inspect'
    if data['slug']=='bundle':return route.fulfill(status=409,json={'error':'skill_ineligible_files'})
    route.fulfill(json=dict(**items[1],sha='a'*64,omitted=2,body='---\nname: writing\n---\nGuide <b>literal text</b>'))
   page.route('**/api/skill-library',registry_response)
   tools.get_by_text('ClawHub library',exact=True).click()
   skill_search=tools.get_by_label('Find a skill',exact=True)
   for publisher,slug in [('terrycarter1985','markdown-table-generator'),('mike47512','release-notes'),('huajianjiu000','professional-email-writer')]:
    pick(slug)
    expect(skill_search).to_have_value('@'+publisher+'/'+slug)
   skill_search.fill('writing')
   pick('Search ClawHub')
   bundle=tools.locator('.work-source').filter(has_text='@fixture/bundle')
   guide=tools.locator('.work-source').filter(has_text='@fixture/writing')
   bundle.get_by_role('button',name='Inspect release').click()
   expect(bundle.get_by_role('status')).to_contain_text('single SKILL.md')
   guide.get_by_role('button',name='Inspect release').click()
   expect(guide).to_contain_text('Only the guide will be used.')
   expect(guide.get_by_label('SKILL.md',exact=True)).to_have_value(re.compile('<b>literal text</b>'))
   expect(guide.get_by_role('button',name='Request admin approval')).to_be_visible()
   expect(bundle.get_by_role('button',name='Request admin approval')).to_have_count(0)
   expect(bundle.get_by_role('status')).to_contain_text('single SKILL.md')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   skill_search.fill('changed')
   expect(tools.get_by_role('button',name='Inspect release')).to_have_count(0)
   tools.get_by_text('ClawHub library',exact=True).click()
   print('PASS ClawHub keeps inspection feedback and approval scoped to the matching release')
   tools.get_by_text('Language and response style',exact=True).click()
   pick('Load preferences')
   tools.get_by_label('Reply language').select_option('ar')
   pick('Save preferences')
   expect(tools.get_by_text('Agent preferences saved for new tasks.',exact=True)).to_be_visible()
   tools.get_by_text('Agent name and description',exact=True).click()
   pick('Load identity')
   tools.get_by_label('Agent nickname',exact=True).fill('Nova')
   tools.get_by_label('Role description, optional').fill('Research')
   pick('Save identity')
   expect(tools.get_by_text('Agent identity saved.',exact=True)).to_be_visible()
   tools.get_by_text('Persistent memory',exact=True).click()
   pick('Load note')
   tools.get_by_label('Saved note',exact=True).fill('UI fixture')
   pick('Save note')
   expect(tools.get_by_text('Note saved.',exact=True)).to_be_visible()
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   capture('owner-settings')
   tools.get_by_text('Usage and connections',exact=True).click()
   tools.get_by_label('Usage period').select_option('30')
   page.route('**/api/usage/history?days=30',lambda route:route.fulfill(json={
       'days':30,'totals':dict(tokens=950,agent=750,chat=200,missing=0,held=0),
       'daily':[dict(date='2026-12-18',tokens=950,agent=750,chat=200)]}))
   pick('Token charges')
   expect(tools.get_by_text('Receipts updated.',exact=True)).to_be_visible()
   expect(tools.get_by_text('Chat 200 · Agent 750',exact=True)).to_be_visible()
   pick('Engine report')
   tools.get_by_text('Tokens by day and category',exact=True).click()
   expect(tools.locator('meter')).to_have_attribute('value','700')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   tools.get_by_text('Explore skills',exact=True).click()
   tools.get_by_label('Skills for agent').select_option('research')
   pick('Check skills')
   tools.get_by_text('Run approved skill',exact=True).click()
   expect(tools.get_by_label('Skill instructions',exact=True)).to_be_visible()
   tools.get_by_text('Task idea',exact=True).click()
   pick('Review task draft')
   expect(tools.get_by_label('Task instructions')).to_have_value(re.compile('.*summarize.*',re.S))
   tools.get_by_role('combobox',name='Project',exact=True).select_option('demo')
   pick('Manage session')
   expect(tools.get_by_label('Thinking level')).to_be_visible()
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   tools.get_by_text('Session usage and tools',exact=True).click()
   metrics=tools.locator('.session-metrics')
   expect(metrics.get_by_text('Unavailable',exact=True)).to_be_visible()
   expect(metrics.get_by_text('123',exact=True)).to_be_visible()
   expect(metrics.locator('meter').first).to_have_attribute('value','73')
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   tools.get_by_label('Thinking level').scroll_into_view_if_needed()
   capture('native-session')
   pick('Lord Studio')
   tools.get_by_text('Create from a brief',exact=True).click()
   tools.get_by_label('Output file',exact=True).select_option('pptx')
   tools.get_by_label('File brief',exact=True).fill('Studio deck fixture')
   pick('Generate draft with Agent')
   runs.get_by_role('button',name='Edit or share',exact=True).click(timeout=12000)
   expect(tools.get_by_label('Format',exact=True)).to_have_value('pptx')
   expect(tools.locator('.lord-slide')).to_have_count(2)
   assert broker.calls[-1].get('context') is None
   assert '```slides' in broker.calls[-1]['prompt']
   print('PASS Studio brief through worker and isolated test broker to editable slides')
   page.unroute('**/api/skill-library')
   page.keyboard.press('Escape')
   page.locator('#runsButton').click()
   runs.get_by_role('button',name='Export a table').click()
   runs.get_by_role('button',name='Save as Skill',exact=True).click(timeout=5000)
   expect(tools.get_by_label('Reusable instructions',exact=True)).to_have_value('Export a table')
   expect(tools.get_by_label('Output format',exact=True)).to_have_value('csv')
   expect(tools.get_by_label('Require a new file on every run',exact=True)).to_be_checked()
   tools.get_by_label('Name',exact=True).fill('Monthly export')
   pick('Save')
   pick('Monthly export')
   pick('Run manually')
   expect(tools.get_by_text('Choose a new file to run this skill.',exact=True)).to_be_visible()
   tools.get_by_label('New file for this run',exact=True).set_input_files({'name':'june.csv','mimeType':'text/csv','buffer':b'item,qty\nWater,2'})
   expect(tools.get_by_text('This run will include the new file text · june.csv',exact=True)).to_be_visible()
   tools.get_by_text('Review extracted text',exact=True).click()
   expect(tools.locator('.artifact-editor details pre')).to_contain_text('Water,2')
   with page.expect_request('**/api/work') as submitted:
    pick('Run manually')
   assert submitted.value.post_data_json['template']['revision']==1
   expect(runs.locator('.run-current .run-grid')).to_be_visible(timeout=10000)
   assert broker.calls[-1]['context']=={'attachment':{'name':'june.csv','content':'item,qty\nWater,2'}}
   assert broker.calls[-1]['format']=='csv'
   print('PASS fresh CSV skill run did not replay prior input or chat context')
   # A filled field can make a harmless template sensitive. Recheck the
   # expanded request on every run, even if a client claims an old approval.
   def post(path,payload,expected):
    response=page.request.post(origin+path,data=payload,headers={'Origin':origin})
    assert response.status==expected, (path,response.status,response.text()[:80])
    return response.json()
   last=submitted.value.post_data_json
   old=last['template']
   change=dict(action='save',kind='template',id=old['id'],revision=old['revision'],category='task',
               name='Monthly export',body='{{action}} the report',fileRequired=True,format='csv')
   changed=post('/api/lord',change,200)
   post('/api/work',{**last,'requestId':'obsolete'},409)
   active=dict(template=dict(id=old['id'],revision=changed['revision'],values=['Send']),
               mode='agent',title='Send the report',format='csv',run=True,review='approved')
   assert post('/api/work',{**active,'requestId':'nofile'},400)['error']=='file_required'
   before=len(broker.calls)
   for i in range(2):
    result=post('/api/work',{**active,'file':last['file'],'requestId':'reviewed-'+str(i)},201)
    assert result['review']
    requests=page.request.get(origin+'/api/studio').json()['reviews']
    ticket=next(r for r in requests if r['job']==result['id'] and r['state']=='pending')
    post('/api/studio',dict(action='decline',id=ticket['id']),200)
   assert len(broker.calls)==before
   print('PASS obsolete skill blocked and every sensitive replay requires its own approval')
   page.keyboard.press('Escape')
   page.locator('#lang').click()
   page.goto(origin+'/#agent-workspace')
   expect(tools.get_by_text('الذاكرة الدائمة',exact=True)).to_be_visible()
   assert tools.evaluate('el=>el.scrollWidth<=el.clientWidth')
   capture('workspace-ar')
   page.keyboard.press('Escape')
   page.unroute_all(behavior='wait')
   assert not errors, errors
   assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
 finally:
  for proc in [worker, web]:
   if proc is not None and proc.poll() is None:
    proc.terminate()
    proc.wait(timeout=8)
  broker.shutdown()
  broker.server_close()

# Separate browser and origin prevent a previous fixture from approving a stage.
import runpy
runpy.run_path(str(Path(__file__).with_name("lobster_browser.py")))
runpy.run_path(str(Path(__file__).with_name("conversation_browser.py")))
