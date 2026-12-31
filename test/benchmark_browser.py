"""Exercise the authenticated admin lab and API without making model calls."""
from hashlib import scrypt
from pathlib import Path
from tempfile import TemporaryDirectory
from time import sleep, time
import json
import os
import secrets
import socket
import sqlite3
import subprocess
import urllib.error
import urllib.request
from playwright.sync_api import sync_playwright, expect


def exercise(origin, database):
    password = secrets.token_urlsafe(22)
    salt = secrets.token_hex(16)
    digest = scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64)
    target = "a" * 64
    fixture = dict(target=target, model="demo/eligible", chat=True, agent=False, staged=False)
    with sqlite3.connect(database) as db:
        db.execute("INSERT INTO users(id,handle,salt,hash) VALUES(?,?,?,?)", ("op", "operator_l", salt, digest.hex()))
        now = int(time() * 1000)
        lab = dict(version=1, applied=dict(daily=450), at=now, remaining=450, guard=False, armed=False, staging=True,
                   exceptions=[], total=1, candidates=[fixture])
        db.execute("INSERT INTO evaluation_status VALUES(1,?,?)", (now, json.dumps(dict(lab=lab))))
    with sync_playwright() as p:
        api = p.request.new_context(base_url=origin, extra_http_headers={"Origin": origin})
        assert api.post('/api/register', data={"handle": "member_l", "password": password}).ok
        assert api.post('/api/admin/ai/benchmark', data={"action": "status"}).status == 403
        browser = p.chromium.launch(executable_path=os.environ["CHROME_BIN"], args=["--no-sandbox"])
        page = browser.new_page(locale="en-US", viewport={"width": 360, "height": 780}, service_workers='block')
        page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin+"/") else route.abort())
        page.set_default_timeout(12500)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        prompts, cancel = [], []
        def answer(dialog):
            prompts.append(dialog.message)
            if cancel:
                cancel.pop()
                dialog.dismiss()
            else:
                dialog.accept()
        page.on("dialog", answer)
        page.goto(origin, wait_until="domcontentloaded", timeout=90000)
        page.locator("#account").click()
        page.locator("#handle").fill("operator_l")
        page.locator("#password").fill(password)
        page.locator("#authGo").click()
        page.locator("#adminNav").click()
        section = page.locator("#center")
        section.get_by_role("button", name="AI & costs", exact=True).click()
        panel = section.locator(".ai-box > details").filter(has=page.locator("summary", has_text="Model Benchmark Lab"))
        panel.locator(":scope > summary").click()
        expect(panel.get_by_label("Model", exact=True)).to_have_value(target)
        panel.get_by_text("Evaluation and retest policy", exact=True).click()
        panel.get_by_label("Lab calls per rolling day").fill("148")
        with page.expect_response(lambda r: r.url.endswith("/api/admin/ai/benchmark")) as changed:
            panel.get_by_role("button", name="Save evaluation policy").click()
        assert changed.value.ok
        expect(panel).to_contain_text("Waiting for the router to apply the policy")
        expect(panel.get_by_label("Lab calls per rolling day")).to_have_value("148")
        panel.get_by_text("Evaluation and retest policy", exact=True).click()
        panel.get_by_label("Rounds per check").select_option("3")
        expect(panel).to_contain_text("Suite call budget 81")
        with page.expect_response(lambda r: r.url.endswith("/api/admin/ai/benchmark")) as action:
            panel.get_by_role("button", name="Test & Evaluate").click()
        assert action.value.ok
        expect(panel).to_contain_text("Saved for the next evaluator cycle")
        expect(panel.get_by_role("button", name="Test & Evaluate")).to_be_disabled()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        with sqlite3.connect(database) as db:
            job = db.execute("SELECT id,rounds FROM benchmark_requests WHERE target=?", (target,)).fetchone()
            assert job and job[1] == 3
            assert db.execute("SELECT actor FROM audit WHERE action='benchmark-start'").fetchone() == ("op",)
            db.execute("DELETE FROM benchmark_requests")
            kinds = 'arabic egyptian reasoning sites tabs invoice coding json tools sequence delegate recovery'.split()
            fixture['run'] = dict(id=job[0], rounds=3, tested=36, graded=36, chat=93, agent=79, score=81, change=-10,
                                  baseline=91, verdict="chat", state="done", updated=now, calls=81, input=2000, output=400,
                                  priced=79, metered=81, nanoUSD=180000, ms=40000,
                                  byKind={k: [81, 3, 0, 1200, 15000, 3, 3, None] for k in kinds})
            db.execute("UPDATE evaluation_status SET report=?", (json.dumps(dict(lab=lab)),))
        panel.get_by_role("button", name="Refresh", exact=True).click()
        expect(panel.locator("tr")).to_have_count(13)
        expect(panel).to_contain_text("Quality fell")
        expect(panel).to_contain_text("$0.00018 (79/81)")
        panel.get_by_role("button", name="Enable automatic checks and admission gate").click()
        expect(panel).to_contain_text("Setting change awaiting sync")
        rollout=dict(revision=1,primary='added',chat=True,agent=True,secondary='failed',
                     secondaryChat=True,secondaryAgent=False,passed=23,trials=24)
        with sqlite3.connect(database) as db:
            lab.update(token="b" * 64, holds=[], globalFallback=False, fallbackOff=False,rollout=rollout)
            fixture.update(bound="d" * 64, connections=1, canPause=True, usable=["chat"], automatic=True,
                           traffic=dict(ok=12, failed=1, last=now))
            db.execute("UPDATE evaluation_status SET report=?", (json.dumps(dict(lab=lab)),))
        panel.get_by_role("button", name="Refresh", exact=True).click()
        expect(panel).to_contain_text("Emergency fallback for direct calls On")
        expect(panel).to_contain_text("Global fallback after combo failure Off")
        report=panel.locator('[data-qualification]')
        expect(panel).to_contain_text('Chat extension · added · Chat + Agent')
        expect(report).to_have_count(0)  # no inference from legacy aggregate counts
        expect(panel).to_contain_text("successful 12")
        expect(panel.get_by_role("button", name="Test & Evaluate")).to_be_disabled()
        panel.get_by_role("button", name="Pause in combos", exact=True).click()
        expect(panel).to_contain_text("Awaiting router confirmation")
        with sqlite3.connect(database) as db:
            assert db.execute("SELECT action,target FROM combo_request").fetchone() == ("suspend", target)
        # Use the local evaluator snapshot store and the real command endpoint.
        # No upstream connection or provider credentials exist in this fixture.
        fingerprint = fixture["bound"]
        with sqlite3.connect(database) as db:
            db.execute("DELETE FROM combo_request")
            revision, rules = db.execute("SELECT revision,data FROM benchmark_rules WHERE id=1").fetchone()
            rate = db.execute("""INSERT INTO ai_tariffs
                (resolved,fingerprint,since,until,prompt,completion,cache,source,author,added,observed)
                VALUES(?,?,?,?,0,0,0,'fixture','op',?,?)""",
                (fixture["model"],fingerprint,now-1000,now+600000,now,now)).lastrowid
        lab.update(guard=True,armed=True,fallbackOff=True,applied=json.loads(rules),remaining=100)
        expiry=now+lab['applied']['days']*86400000
        fixture.update(chat=False,agent=False,staged=True,usable=[],canPause=False,automatic=False,
                       admit=["chat","agent"],permit=dict(chat=1,agent=1,until=expiry))
        fixture['run'].update(started=now-1000,chatOk=True,agentOk=True,chat=99,agent=99,score=99,verdict='agent',
                              priced=0,nanoUSD=0,byKind={k:[99,3,0,1200,0,0,3,None] for k in kinds})
        def publish():
            payload = dict(lab=lab,targets=[dict(model=fixture["model"],fingerprint=fingerprint,windows=[])])
            with sqlite3.connect(database) as db:
                db.execute("UPDATE evaluation_status SET report=?", (json.dumps(payload),))
        def command(section,label,action):
            with page.expect_response(lambda r: r.url.endswith("/api/admin/ai/benchmark")) as sent:
                section.get_by_role("button",name=label,exact=True).click()
            response=sent.value
            assert response.ok, (action,response.status)
            assert response.request.post_data_json['action']==action
            assert response.request.post_data_json==dict(action=action,acknowledged=True,
                revision=revision,target=target,token=lab['token'])
            expect(section.get_by_role('button',name='Refresh' if section is panel else 'تحديث',exact=True)).to_be_enabled()
        def refresh():
            publish()
            section.get_by_role("button",name="AI & costs",exact=True).click()
            panel.locator(":scope > summary").click()
        chat='Request admission to Chat'
        agent='Request admission to Agent'
        admission=panel.get_by_role("button",name="Request admission to")
        answer=dict(kind='reasoning',round=2,reason='answer')
        transient=dict(kind='reasoning',round=2,reason='http-503')
        initial=dict(**transient,originalPassed=23,originalTrials=24,originalGraded=23)
        supplemental=report.locator('[data-recheck]')
        rollout.update(graded=24,issues=[answer])
        refresh()
        expect(report).to_contain_text('Full marks 23/24 · Graded 24/24 · Below full marks 1 · Ungraded 0')
        expect(report).to_contain_text('Reasoning · Round 2 · Answer below full marks')
        expect(report).to_contain_text('Qualification was not approved')
        expect(supplemental).to_have_count(0)
        expect(panel).to_contain_text('Additional provider test · failed · Chat')
        expect(report.get_by_role('button')).to_have_count(0)
        expect(admission).to_have_count(0)  # valid zero tariff, no free-only approval
        with sqlite3.connect(database) as db:
            db.execute("INSERT INTO benchmark_authority VALUES(?,?)",(target,rate))
        fixture.update(automatic=True)
        rollout.update(graded=23,issues=[dict(kind='tools',round=1,reason='timeout')])
        refresh()
        expect(report).to_contain_text('Full marks 23/24 · Graded 23/24 · Below full marks 0 · Ungraded 1')
        expect(report).to_contain_text('Tool call · Round 1 · Ungraded · Response timed out')
        expect(admission).to_have_count(0)
        fixture.update(automatic=False)
        fixture['permit']['until']=now-1
        rollout.update(passed=22,graded=23,issues=[answer,dict(kind='invoice',round=1,reason='http-429')])
        refresh()
        expect(report.locator('li')).to_have_count(2)
        expect(report).to_contain_text('Invoice and payments · Round 1 · Ungraded · HTTP 429')
        expect(admission).to_have_count(0)
        fixture['permit']['until']=expiry
        fixture['run']['agentOk']=False
        rollout.update(passed=23,graded=23,issues=[dict(kind='invoice',round=1,reason='private-unrecognized-value')])
        refresh()
        expect(report).to_have_count(0)
        expect(panel).not_to_contain_text('private-unrecognized-value')
        expect(panel.get_by_role('button',name=agent,exact=True)).to_have_count(0)
        fixture['run']['agentOk']=True
        rollout.update(graded=23,issues=[answer])
        lab['at']=now-610000
        refresh()
        expect(report).to_have_count(0)  # inconsistent graded / answer totals
        expect(admission).to_have_count(0)
        rollout.update(graded=23,issues=[transient],recheck=dict(initial,state='pending'),secondary='testing')
        lab['at']=now
        fixture['admit']=['agent']
        refresh()
        expect(supplemental).to_contain_text('Original run · Full marks 23/24 · Graded 23/24')
        expect(supplemental).to_contain_text('Reasoning · Round 2 · Ungraded · HTTP 503')
        expect(supplemental).to_contain_text('Single supplemental check · Pending')
        expect(report).not_to_contain_text('Combined result')
        expect(panel.get_by_role('button',name=chat,exact=True)).to_have_count(0)
        expect(panel.get_by_role('button',name=agent,exact=True)).to_be_visible()
        fixture['admit']=['chat','agent']
        rollout.update(recheck=dict(initial,state='stopped'),secondary='blocked')
        refresh()
        expect(supplemental).to_contain_text('Single supplemental check · Stopped')
        expect(report).not_to_contain_text('Combined result')
        expect(report).not_to_contain_text('Total attempts 25')
        expect(admission).to_have_count(2)
        expect(panel).not_to_contain_text(fingerprint[:12])
        cancel.append(True)
        panel.get_by_role('button',name=agent,exact=True).click()
        assert 'Agent' in prompts[-1] and fixture['model'] in prompts[-1] and fingerprint[:12] not in prompts[-1]
        with sqlite3.connect(database) as db:
            assert not db.execute("SELECT 1 FROM combo_request").fetchone()
        command(panel,chat,'admitChat')
        assert 'Chat' in prompts[-1]
        expect(admission).to_have_count(0)
        expect(panel).to_contain_text('Request pending')
        expect(panel).not_to_contain_text('Router confirmed admission')
        expect(panel).not_to_contain_text('Settings saved')
        with sqlite3.connect(database) as db:
            assert db.execute("SELECT action,target FROM combo_request").fetchone()==('admitChat',target)
            db.execute("UPDATE combo_request SET result='changed'")
        fixture.update(chat=True,staged=False,usable=['chat'])
        rollout.update(secondary='passed',secondaryAgent=True,passed=24,graded=24,issues=[],
                       recheck=dict(initial,state='completed'))
        refresh()
        expect(supplemental).to_contain_text('Original run · Full marks 23/24 · Graded 23/24')
        expect(supplemental).to_contain_text('Single supplemental check · Completed')
        expect(supplemental).to_contain_text('Total attempts 25')
        expect(report).to_contain_text('Combined result · Full marks 24/24 · Graded 24/24')
        expect(panel).not_to_contain_text('24/24 trials passed')
        expect(report.get_by_role('button')).to_have_count(0)
        expect(panel).to_contain_text('Router confirmed admission to Chat')
        expect(panel.get_by_role('button',name=chat,exact=True)).to_have_count(0)
        expect(panel.get_by_role('button',name=agent,exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.locator("#lang").click()
        page.locator("#adminNav").click()
        if not section.get_by_text("معمل تقييم الموديلات", exact=True).count():
            section.get_by_role("button", name="الذكاء والتكلفة", exact=True).click()
        section.get_by_text("معمل تقييم الموديلات", exact=True).click()
        expect(section.get_by_role("button", name="اختبر وقيّم", exact=True)).to_be_visible()
        expect(section.get_by_text("استكمال بعد عطل", exact=True)).to_be_visible()
        arabic = section.locator(".ai-box > details").filter(has=page.locator("summary", has_text="معمل تقييم الموديلات"))
        detail=arabic.locator('[data-qualification]')
        expect(detail).to_contain_text('الاختبار الأصلي · الدرجة الكاملة 23/24')
        expect(detail).to_contain_text('تحليل مركب · الجولة 2 · بدون تقييم · HTTP 503')
        expect(detail).to_contain_text('فحص تكميلي واحد · اكتمل')
        expect(detail).to_contain_text('النتيجة المجمّعة · الدرجة الكاملة 24/24')
        expect(arabic).to_contain_text('نقل مسار الشات · added · Chat + Agent')
        command(arabic,'طلب الإضافة إلى الإيجنت','admitAgent')
        assert 'الإيجنت' in prompts[-1] and fixture['model'] in prompts[-1]
        expect(arabic).to_contain_text('الطلب في الانتظار')
        with sqlite3.connect(database) as db:
            db.execute("UPDATE combo_request SET result='rejected'")
        rollout.update(secondary='failed',secondaryAgent=False,passed=23,graded=24,issues=[answer],
                       recheck=dict(initial,state='completed',reason='answer'))
        publish()
        section.get_by_role("button",name="الذكاء والتكلفة",exact=True).click()
        arabic.locator(":scope > summary").click()
        expect(detail.locator('[data-recheck]')).to_have_count(0)
        expect(detail).to_contain_text('تحليل مركب · الجولة 2 · إجابة أقل من الدرجة الكاملة')
        expect(detail).to_contain_text('التأهيل لم يُعتمد')
        expect(arabic).to_contain_text('الموجّه رفض التغيير')
        expect(arabic).not_to_contain_text('الموجّه أكّد الإضافة')
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        browser.close()
        print("OK — admin-only lab, admin queue controls, three rounds, staged opt-in, regression and Arabic mobile layout")


with TemporaryDirectory(prefix="lord-benchmark-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    database = Path(temp) / "lab.sqlite"
    settings = dict(PORT=str(port), DB_PATH=str(database), APP_ORIGIN=origin, PLATFORM_ADMIN_ID="op",
                    CHAT_GATEWAY_KEY="test-only", CHAT_GATEWAY_URL="", CHAT_MODEL="")
    server = subprocess.Popen(["node", "server.mjs"], env={"PATH":os.environ["PATH"],"HOME":temp,**settings})
    try:
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("Fixture unavailable")
            try:
                urllib.request.urlopen(origin + "/health", timeout=1).close()
                break
            except urllib.error.URLError:
                sleep(.1)
        exercise(origin, database)
    finally:
        server.terminate()
        server.wait(timeout=10)
