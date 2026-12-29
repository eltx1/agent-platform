"""Mobile Workflows UI test. All users and API responses are local fixtures."""
import os
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


with tempfile.TemporaryDirectory(prefix="workflows-") as tmp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = dict(PORT=str(port), APP_ORIGIN=origin, PATH=os.environ["PATH"],
               DB_PATH=str(Path(tmp) / "member.sqlite"))
    web = subprocess.Popen(["node", "server.mjs"], env=env)
    try:
        for _ in range(80):
            try:
                urllib.request.urlopen(origin + "/health", timeout=1).close()
                break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("App fixture failed to start")
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=os.environ.get("CHROME_BIN", "/usr/bin/chromium"))
            for lang in ("ar", "en"):
                page = browser.new_page(viewport={"width": 370, "height": 810},
                                        locale="ar-EG" if lang == "ar" else "en-US")
                def t(ar, en):
                    return ar if lang == "ar" else en
                errors, requests, prepares = [], [], []
                page.add_init_script("Object.defineProperty(navigator,'connection',{value:{saveData:true}})")
                def ready_state(route):
                    response=route.fetch()
                    data=response.json()
                    if data.get("user"):
                        data.update(agentReady=True,privateBrowserLive=True)
                    route.fulfill(response=response,json=data)
                def prepare(route):
                    prepares.append(route.request.post_data_json)
                    if lang=="en" and len(prepares)==1:
                        return route.fulfill(json={"ready":False,"retry":True})
                    route.fulfill(json={"ready":True})
                page.route("**/api/state",ready_state)
                page.route("**/api/prepare-workspace",prepare)
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(origin + "/#signup")
                page.locator("#handle").fill("workflow_" + lang)
                page.locator("#password").fill("local-only-password")
                page.locator("#authGo").click()
                expect(page.locator("#desk")).to_be_visible()
                def enable(route):
                    r = route.fetch()
                    data = r.json()
                    data["workflowReady"] = data["engine"]["work"] = data["engine"]["access"]["resume"] = True
                    data["engine"].update(python=True,acp=True,acpSource=True)
                    data["engine"]["access"]["coding"]=True
                    route.fulfill(response=r, json=data)
                preview = {"id":"one", "stage":0, "recipe":"editorial", "state":"review",
                           "revision":"r1", "brief":"مرحلة تجريبية",
                           "steps":[{"job":"private","stage":0,"state":"complete","text":"<img> draft"}]}
                def api(route):
                    data = route.request.post_data_json
                    requests.append(data)
                    action = data["action"]
                    if action == "list":
                        return route.fulfill(json={"items":[preview] if len(requests)>1 else []})
                    if action == "approve":
                        assert data == {"action":"approve","id":"one","revision":"r1","note":"<em>Keep two examples</em>"}
                        preview["steps"][0]["note"]=data["note"]
                        preview.update({"revision":"r2","stage":1})
                        preview["steps"].append({"job":"second","stage":1,"state":"complete","text":"second result"})
                    if action == "cancel":
                        assert data == {"action":"cancel","id":"one","revision":"r2"}
                        preview["state"]="closed"
                    route.fulfill(json=preview)
                page.route("**/api/studio",enable)
                page.route("**/api/workflows",api)
                def button(name):
                    return page.get_by_role("button",name=name,exact=True)
                def panel():
                    page.locator("#openStudio").click()
                    button(t("مسارات العمل","Workflows")).click()
                panel()
                page.get_by_label(t("الهدف والمعلومات المتاحة","Goal and available information")).fill(preview["brief"])
                button(t("بدء المرحلة الأولى","Start first step")).click()
                expect(page.locator(".suite-dialog[open] pre")).to_have_text("<img> draft")
                page.keyboard.press("Escape")
                panel()
                page.get_by_role("button",name=preview["brief"]).click()
                page.get_by_label(t("توجيه اختياري للمرحلة التالية","Optional guidance for the next step")).fill("<em>Keep two examples</em>")
                button(t("موافقة وبدء المسودة","Approve and start Draft")).click()
                expect(page.locator(".suite-dialog[open] pre").last).to_have_text("second result")
                expect(page.locator(".suite-dialog[open] details").first).to_contain_text("<em>Keep two examples</em>")
                expect(page.locator(".suite-dialog[open] details em")).to_have_count(0)
                page.once("dialog",lambda d:d.accept())
                button(t("إنهاء المسار هنا","End workflow here")).click()
                expect(page.get_by_text(t("انتهى المسار","Ended"),exact=True)).to_be_visible()
                assert [d["action"] for d in requests] == ["list","start","list","get","approve","cancel"]
                assert page.locator(".suite-dialog[open]").evaluate("e => e.scrollWidth <= e.clientWidth")
                cells, sent = [], []
                answer={"id":"ACP-test","title":"Review","mode":"agent","created":1,
                        "state":"complete","format":"txt","events":[{"state":"queued","created":1000}],
                        "phases":{"attempt":1150,"sent":1200,"admitted":39120,"returned":43580,"reviewed":53340,
                                  "relay":{"firstMs":1100,"completeMs":3200}},
                        "result":"Review\n```python\nassert 2+3==5\n```"}
                def cell(route):
                    cells.append(route.request.post_data_json)
                    route.fulfill(json={"state":"done","output":"private-output"})
                def send_code(route):
                    sent.append(route.request.post_data_json)
                    route.fulfill(json={"review":False, "id":answer["id"]})
                def result(route):
                    op=route.request.post_data_json
                    if op["action"]=="save":
                        assert op["kind"]=="draft" and op["category"]=="txt" and op["body"]=="private-output"
                        assert set(op)=={"action","kind","category","name","body"}
                        return route.continue_()
                    assert route.request.post_data_json=={"action":"result","id":answer["id"]}
                    route.fulfill(json=answer)
                page.route("**/api/agent/run?id=ACP-test",lambda route:route.fulfill(json=answer))
                page.route("**/api/lord",result)
                page.route("**/api/code/python",cell)
                page.route("**/api/skill-library",send_code)
                # Data Saver suppresses the initial arrival and workflow focus.
                assert not prepares
                page.evaluate("navigator.connection.saveData=false")
                button("Lord Computer").click()
                button(t("فتح محرر Python","Open Python editor")).click()
                dialog=page.locator(".suite-dialog[open]")
                data_file=dialog.get_by_label(t("ملف بيانات اختياري","Optional data file"))
                data_file.set_input_files({"name":"private.csv","mimeType":"text/csv","buffer":b"bad\x00data"})
                expect(dialog).to_contain_text(t("اختار ملف UTF-8","Choose a valid UTF-8"))
                button(t("تشغيل معزول","Run isolated")).click()
                assert not cells
                csv="client,qty\nPRIVATE_ROW,4\nمثال,5"
                data_file.set_input_files({"name":"private.csv","mimeType":"text/csv","buffer":csv.encode()})
                expect(dialog).to_contain_text(t("جاهز للتشغيل","Ready to run"))
                button(t("إدراج كود تلخيص CSV","Insert CSV summary code")).click()
                assert not cells
                button(t("تشغيل معزول","Run isolated")).click()
                expect(dialog.locator("pre")).to_have_text("private-output")
                assert len(cells)==1 and set(cells[0])=={"code","input"}
                assert cells[0]["input"]==csv and "input_text" in cells[0]["code"]
                compile(cells[0]["code"], "<csv-example>", "exec")
                page.once("dialog",lambda d:d.accept())
                button(t("حفظ الناتج في Lord Studio","Save output to Lord Studio")).click()
                expect(dialog).to_contain_text(t("تم حفظ الناتج في Lord Studio","Output saved to Lord Studio"))
                assert not prepares
                with page.expect_response("**/api/prepare-workspace"):
                    dialog.get_by_text(t("تحسين الكود واختباره مع ACP","Improve and test with ACP"),exact=True).click()
                goal=dialog.get_by_label(t("طلب البرمجة","Coding request"))
                if lang=="en":
                    with page.expect_response("**/api/prepare-workspace",timeout=7000):
                        goal.focus()
                else:
                    goal.focus()
                assert len(prepares)==(2 if lang=="en" else 1)
                assert len({p["prepareId"] for p in prepares})==len(prepares)
                assert all(set(p)=={"mode","thread","prepareId"} and p["mode"]=="agent" and p["thread"] is None for p in prepares)
                expect(dialog.get_by_label(t("ضمّن ناتج التشغيل","Include the displayed output"))).not_to_be_checked()
                assert not sent
                assert dialog.evaluate("e => e.scrollWidth <= e.clientWidth")
                button(t("إرسال الكود إلى ACP","Send code to ACP")).click()
                expect(page.get_by_text(t("قبل قبول طلب النموذج 37.92 s","Before model admission 37.92 s"))).to_be_visible()
                expect(page.get_by_text(t("طلب النموذج ضمن التنفيذ 3.20 s","Model request within execution 3.20 s"))).to_be_visible()
                button(t("مراجعة في محرر Python","Review in Python editor")).click()
                expect(dialog.get_by_label("Python 3",exact=True)).to_have_value("assert 2+3==5")
                editor_notice=t("فتح المحرر لا يشغّل الكود تلقائيًا","Opening the editor never runs code automatically")
                expect(dialog).to_contain_text(editor_notice)
                assert len(sent)==1 and sent[0]["action"]=="acp"
                assert "assert" in sent[0]["title"] and "Python" in sent[0]["title"]
                assert "input_text" not in sent[0]["title"] and "untrusted" not in sent[0]["title"]
                assert sent[0]["source"]==cells[0]["code"] and "PRIVATE_ROW" not in str(sent) and "private-output" not in str(sent)
                assert len(cells)==1
                button(t("تشغيل معزول","Run isolated")).click()
                expect(dialog.locator("pre")).to_have_text("private-output")
                assert cells[-1]=={"code":"assert 2+3==5"} and len(cells)==2
                expect(dialog).not_to_contain_text(t("لم يتم تنفيذه بعد","Nothing has executed yet"))
                assert not errors, errors
                page.close()
            browser.close()
        print("PASS Arabic & English mobile workflow guidance, private CSV, ACP preparation, handoff and timing")
    finally:
        web.terminate()
        web.wait(timeout=15)
