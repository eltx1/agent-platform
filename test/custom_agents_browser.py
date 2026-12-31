"""Local server, private SQLite and synthetic native transport. Run with CHROME_BIN."""
import os
import socket
import subprocess
import tempfile
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


with tempfile.TemporaryDirectory(prefix="assistant-ui-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"https://127.0.0.1:{port}"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=127.0.0.1", "-keyout", "local.key", "-out", "local.crt"],
                   cwd=temp, check=True, stderr=subprocess.DEVNULL)
    preload = Path(temp) / "assistant-fixture.mjs"
    preload.write_text("""
      import http from 'node:http';
      import https from 'node:https';
      import {readFileSync} from 'node:fs';
      const read=file=>readFileSync(new URL(file,import.meta.url));
      http.createServer=listener=>https.createServer({key:read('local.key'),cert:read('local.crt')},listener);
      globalThis.fetch=async (url,opts)=>{
        const {origin,pathname}=new URL(url);
        if(origin!=='http://127.0.0.1:24191')throw Error('External network disabled');
        if(pathname==='/capacity')return Response.json({native:1,work:1,agents:0,
          privateSessions:0,starting:0,availableMiB:32768,canStartAgent:true,canStartPrivate:true,
          draining:false,shared:true});
        const d=JSON.parse(opts.body);
        if(pathname==='/warm'&&d.workspaceId&&d.dialog===false&&d.scope===null&&Object.keys(d).length===3)
          return Response.json({ready:true});
        if(pathname==='/native'&&d.action==='research.web'&&d.query==='public only'&&!opts.body.includes('PRIVATE'))
          return Response.json({items:[{url:'https://example.org/',title:'Sample',date:'2026',text:'Web evidence'}]});
        if(pathname==='/run'&&d.extra.assistant&&d.context.reply==='Assistant fixture complete'
          &&d.context.attachment.content.includes('PRIVATE')&&d.prompt.includes('Fixture'))
          return Response.json({taskId:d.taskId,workspaceId:d.workspaceId,result:'Private follow-up complete'});
        if(pathname==='/run'&&d.extra.assistant&&d.context.reply.includes('Web evidence')
          &&d.context.attachment.content.includes('PRIVATE')&&d.prompt.includes('Fixture'))
          return Response.json({taskId:d.taskId,workspaceId:d.workspaceId,result:'Assistant fixture complete'});
        throw Error('Unexpected operation');
      };
    """)
    env = dict(PATH=os.environ["PATH"], PORT=str(port), APP_ORIGIN=origin,
               DB_PATH=str(Path(temp) / "private.sqlite"), AGENT_EXTENDED_PROTOCOL="1",
               LORD_NOVNC_ROOT=temp, LORD_TENANT_LIVE="1", LORD_PRIVATE_BROWSER="1", LORD_TENANT_OWNERS="*",
               LORD_TENANT_KEY="synthetic-fixture-" * 3, CHAT_MODEL="local-transport")
    web = subprocess.Popen(["node", "--import", str(preload), "server.mjs"], env=env)
    try:
        for _ in range(80):
            try:
                socket.create_connection(("127.0.0.1", port), timeout=.25).close()
                break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("Local web fixture unavailable")
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.getenv("CHROME_BIN", "/usr/bin/chromium"))
            for lang in ("en", "ar"):
                def t(ar, en):
                    return ar if lang == "ar" else en

                page = browser.new_page(ignore_https_errors=True, service_workers="block", viewport={"width": 370, "height": 822}, locale=t("ar-EG", "en-US"))
                page.set_default_timeout(6000)
                errors, preparations = [], []
                page.add_init_script("Object.defineProperty(navigator,'connection',{value:{saveData:true}})")
                page.on("request",lambda r: preparations.append(r.post_data_json) if r.url.endswith("/api/prepare-workspace") else None)
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(origin + "/#signup")
                page.locator("#handle").fill("assistant_ui_" + lang)
                page.locator("#password").fill("synthetic-password")
                page.locator("#authGo").click()
                expect(page.locator("#desk")).to_be_visible()
                area = page.locator(".assistant-panel")

                def panel():
                    page.locator("#openStudio").click()
                    page.get_by_role("button", name=t("مساعديني", "My assistants"), exact=True).click()

                def button(ar, en):
                    return area.get_by_role("button", name=t(ar, en), exact=True)

                def check_width():
                    assert page.locator(".suite-dialog").evaluate("d=>d.scrollWidth<=d.clientWidth+1")

                panel()
                expect(area.locator(".assistant-card")).to_have_count(6)
                check_width()
                area.locator(".assistant-card").nth(4).click()
                area.get_by_label(t("الاسم", "Name"), exact=True).fill("Fixture <img>")
                area.get_by_label(t("البحث على الويب", "Search the web")).check()
                area.locator('input[type="file"]').set_input_files([
                    {"name": "private.csv", "mimeType": "text/csv", "buffer": b"PRIVATE,2"},
                    {"name": "notes.txt", "mimeType": "text/plain", "buffer": b"<img src=x>"}
                ])
                expect(area.locator("pre")).to_have_count(2)
                check_width()
                button("حفظ المساعد", "Save assistant").click()
                expect(area.locator("h3")).to_have_text("Fixture <img>")
                expect(area.locator("img")).to_have_count(0)
                page.reload()
                panel()
                area.locator(".assistant-card").filter(has_text="Fixture").click()
                button("نسخ الأسلوب فقط", "Copy style only").click()
                expect(area.locator("pre")).to_have_count(0)
                expect(area.get_by_label(t("الاسم", "Name"), exact=True)).to_have_value("Fixture <img> · " + t("نسخة", "Copy"))
                expect(area.get_by_label(t("البحث على الويب", "Search the web"))).not_to_be_checked()
                button("إلغاء", "Cancel").click()
                query = area.get_by_role("searchbox")
                query.fill("missing-assistant")
                expect(area.locator(".assistant-card").filter(has_text="Fixture")).to_have_count(0)
                query.fill("fixture")
                area.locator(".assistant-card").filter(has_text="Fixture").click()
                button("تعديل", "Edit").click()
                edits = []
                page.on("request", lambda r: edits.append(True) if r.url.endswith("/api/custom-agents") and r.post_data_json.get("action") == "update" else None)
                button("حفظ المساعد", "Save assistant").click()
                expect(page.get_by_text(t("مفيش تغييرات للحفظ. المهام والموافقات زي ما هي.", "No changes to save. Tasks and approvals are unchanged."), exact=True)).to_be_visible()
                assert not edits
                area.get_by_role("button", name=t("إزالة ", "Remove ") + "notes.txt").click()
                area.get_by_label(t("الاسم", "Name"), exact=True).fill("Fixture edited")
                area.get_by_label(t("قراءة صفحة عامة", "Read a public page")).check()
                summaries = []
                def cancel_edit(dialog):
                    summaries.append(dialog.message)
                    dialog.dismiss()
                page.once("dialog", cancel_edit)
                button("حفظ المساعد", "Save assistant").click()
                assert not edits
                assert t("مراجع محذوفة 1", "References removed 1") in summaries[0]
                assert t("قراءة صفحة عامة", "Read a public page") in summaries[0]
                assert "PRIVATE" not in summaries[0] and "notes.txt" not in summaries[0]
                area.get_by_label(t("قراءة صفحة عامة", "Read a public page")).uncheck()
                page.once("dialog", lambda dialog: dialog.accept())
                button("حفظ المساعد", "Save assistant").click()
                expect(area.locator("h3")).to_have_text("Fixture edited")
                assert len(edits) == 1
                button("سجل الأسلوب", "Style history").click()
                area.locator("summary").filter(has_text="Fixture <img>").click()
                check_width()
                page.once("dialog", lambda dialog: dialog.accept())
                button("استرجع الأسلوب", "Restore style").click()
                expect(area.locator("h3")).to_have_text("Fixture <img>")
                expect(area.locator("pre")).to_have_count(1)
                expect(area.locator("img")).to_have_count(0)
                select = area.locator("select")
                expect(select.locator("option")).to_have_count(2)
                page.evaluate("navigator.connection.saveData=false")
                select.select_option("web_search")
                task = area.get_by_label(t("المهمة", "Task"), exact=True)
                task.fill("Explain the trend")
                assert not preparations
                select.focus()
                select.select_option("")
                with page.expect_response("**/api/prepare-workspace") as warmed:
                    task.focus()
                assert warmed.value.json()=={"ready":True}
                assert len(preparations)==1 and set(preparations[0])=={"mode","thread","prepareId"}
                assert preparations[0]["mode"]=="agent" and preparations[0]["thread"] is None
                select.select_option("web_search")
                area.get_by_label(t("الاستعلام الخارجي", "External query")).fill("public only")
                task.focus()
                assert len(preparations)==1
                check_width()
                button("تشغيل المهمة", "Run task").click()
                expect(page.get_by_text("Assistant fixture complete", exact=True).first).to_be_visible(timeout=12000)
                reply = page.locator(".run-reply textarea")
                with page.expect_response("**/api/prepare-workspace") as follow:
                    reply.fill("Explain the details")
                assert follow.value.json()=={"ready":True}
                assert len(preparations)==2 and preparations[0]["prepareId"]!=preparations[1]["prepareId"]
                assert set(preparations[1])=={"mode","thread","prepareId"}
                page.locator(".run-reply .run-send").click()
                expect(page.get_by_text("Private follow-up complete", exact=True).first).to_be_visible(timeout=12000)
                page.reload()
                panel()
                area.locator(".assistant-card").filter(has_text="Fixture").click()
                expect(area).to_contain_text("Explain the trend")
                expect(area).to_contain_text("Explain the details")
                page.once("dialog", lambda dialog: dialog.accept())
                button("حذف", "Delete").click()
                expect(area.locator(".assistant-card")).to_have_count(6)
                assert not errors, errors
                page.close()
            browser.close()
        print("PASS Arabic and English mobile assistant creation, files, tool settings, launch, history and removal")
    finally:
        web.terminate()
        web.wait(timeout=5)
