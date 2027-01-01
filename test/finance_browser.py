"""Run the real finance API and admin UI against a disposable SQLite database.
No paid connection, operator profile, or external service is required.
"""
from hashlib import scrypt
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from time import sleep, time
import os
import hmac
import json
import secrets
import socket
import sqlite3
import subprocess
from playwright.sync_api import expect, sync_playwright
from pricing_browser import exercise_prices


def check(origin, db_path, billing_secret):
    now = int(time() * 1000)
    owner = "admin_" + secrets.token_hex(4)
    password, salt = secrets.token_urlsafe(22), secrets.token_hex(16)
    hashed = scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64)
    with sqlite3.connect(db_path) as db:
        db.execute("INSERT INTO users(id,handle,salt,hash) VALUES(?,?,?,?)", ("fixture", owner, salt, hashed.hex()))
        db.execute("INSERT INTO ai_models VALUES('sample/direct','Gateway',1,0,0,0)")
        db.execute("INSERT INTO ai_ledger VALUES('job/1','fixture','Starter','agent','Gateway','sample/direct',10,10,0,?)", (now,))
        db.execute("INSERT INTO ai_ledger VALUES('job/2','fixture','Starter','agent','Gateway','agent',10,12,NULL,?)", (now,))
        db.execute("INSERT INTO model_observations(work,model,at) VALUES('job/1','sample/direct',?)", (now,))
        db.execute("INSERT INTO chat_latency VALUES('earlier',?,1250,2900,0)", (now - 900000,))
        db.execute("INSERT INTO chat_latency VALUES('later',?,510,1250,1)", (now - 300000,))
    with sync_playwright() as p:
        user = p.request.new_context(base_url=origin, ignore_https_errors=True, extra_http_headers={"Origin": origin})
        stamp = str(now // 1000)
        payload = json.dumps({"user": "fixture", "provider": "web", "subscription": "demo-sub",
                              "plan": "Plus", "revision": 1, "until": 0,
                              "settlement": {"id": "demo-sale", "kind": "income", "currency": "USD",
                                             "cents": 1250, "occurred": now}})
        signature = hmac.digest(billing_secret.encode(), (stamp + "." + payload).encode(), "sha256").hex()
        assert user.post("/api/integrations/subscriptions", data=payload, headers={
            "x-platform-time": stamp, "x-platform-signature": signature, "Content-Type": "application/json"}).ok
        assert user.post("/api/register", data={"handle": "member_f", "password": password}).ok
        assert user.get("/api/admin/finance").status == 403
        assert user.post("/api/admin/finance", data={"action": "strict"}).status == 403
        assert user.post("/api/admin/finance", data={"action": "comboOnly", "plan":"Starter", "enabled":True, "confirm":True}).status == 403
        assert user.get("/api/admin/finance?view=statement").status == 403
        assert user.get("/api/admin/finance?view=verification").status == 403
        assert user.get("/api/admin/finance?view=operationsSnapshot").status == 403
        assert user.post("/api/admin/finance", data={"action": "previewFees"}).status == 403
        browser = p.chromium.launch(executable_path=os.environ["CHROME_BIN"], args=["--no-sandbox"])
        page = browser.new_page(ignore_https_errors=True, service_workers="block", locale="en-US", viewport={"width": 360, "height": 790})
        page.set_default_timeout(11000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda d: d.accept())
        page.goto(origin)
        page.locator("#account").click()
        page.locator("#handle").fill(owner)
        page.locator("#password").fill(password)
        page.locator("#authGo").click()
        page.locator("#adminNav").click()
        section = page.locator("#center")
        section.get_by_role("button", name="AI & costs", exact=True).click()
        review = section.locator(".ai-box > details").filter(has=page.locator("summary", has_text="Operating review"))
        with page.expect_response(lambda r: r.url.endswith("/api/admin/finance?view=operationsSnapshot")) as reading:
            review.locator("summary").click()
        assert reading.value.ok
        data = reading.value.json()
        assert len(data["months"]) == 2 and data["months"][1]["gaps"]["missingFees"] == 1
        assert data["timing"]["week"]["chat"]["count"] == 2
        assert data["acceptance"]["physicalVoice"] is None
        assert all(v not in json.dumps(data) for v in (owner,"demo-sub","demo-sale","private-handle","job/1","sample/direct"))
        expect(review).to_contain_text("Read at")
        expect(review).to_contain_text("Undetermined")
        expect(review).to_contain_text("$12.50")
        expect(review).to_contain_text("1.250")
        expect(review).to_contain_text("Free plan restricted to free calls")
        expect(review).to_contain_text("Calls with observed fallback")
        assert data["acceptance"]["routes"]["total"] >= 0
        expect(review).to_contain_text("Peak concurrent users")
        expect(review).to_contain_text("Handoffs")
        expect(review).to_contain_text("Returns to agent")
        expect(review).to_contain_text("On-device evidence required")
        expect(review).to_contain_text("No voluntary reports in this period.")
        expect(review).to_contain_text("Access then disconnect")
        expect(review).to_contain_text("Awaiting a signed reading")
        with sqlite3.connect(db_path) as db:
            sample = {"count":3,"failed":0,"priced":2,"zeros":1,"provider":1,"estimate":1,
                      "unpriced":1,"usd":"0.0000000297","providerUSD":"0.0000000000",
                      "byModel":[{"vendor":"demo","model":"test-model","success":3,"priced":2,"provider":1,
                                  "usd":"0.0000000297","providerUSD":"0.0000000000"}]}
            ledger = {"count":2,"failed":0,"priced":1,"zeros":0,"provider":0,"estimate":1,
                      "unpriced":1,"usd":"0.1234567891","providerUSD":None,
                      "byModel":[{"vendor":None,"model":None,"success":2,"priced":1,"provider":0,
                                  "usd":"0.1234567891","providerUSD":None}]}
            db.execute('INSERT INTO gateway_spend VALUES(1,?,?)',(now,json.dumps([{
              "month":datetime.now(timezone.utc).strftime("%Y-%m"),"history":sample,"ledger":ledger,"logs":None}])))
            db.execute("INSERT INTO speech_totals VALUES(?,'ios-web',1,2,1,1700,5,1,1,1,1,1,1,1040,0,0,0,0,0)", (now//86400000,))
        with page.expect_response(lambda r: r.url.endswith("/api/admin/finance?view=operationsSnapshot")) as refreshed:
            review.get_by_role("button", name="Refresh operating review").click()
        assert refreshed.value.ok
        expect(review).to_contain_text("$0.0000000297")
        expect(review).to_contain_text("Ledger estimates by provider and model")
        expect(review).to_contain_text("Usage history by provider and model")
        expect(review).to_contain_text("Other models")
        expect(review).to_contain_text("test-model")
        expect(review).to_contain_text("$0.1234567891")
        expect(review).to_contain_text("iOS browser")
        expect(review).to_contain_text("20.0%")
        expect(review).to_contain_text("Device clear / rated")
        expect(review).to_contain_text("On-device evidence required")
        expect(review).to_contain_text("Read at")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        review.locator("summary").click()
        expect(review.locator("table")).to_have_count(0)
        costs, profit, quota = [section.locator(".ai-box > details").filter(has=page.locator("summary", has_text=name))
                                for name in ["Real cost · accounts", "Profit monitor · subscriptions", "Free quota manager"]]
        costs.locator("summary").click()
        costs.get_by_role("button", name="@" + owner).click()
        costs.get_by_role("button", name="job", exact=True).click()
        expect(costs.locator("tbody tr")).to_have_count(2)
        costs.get_by_role("button", name="Reset filters").click()
        costs.get_by_label("Group by").select_option("model")
        expect(costs.get_by_role("button", name="sample/direct")).to_be_visible()
        profit.locator("summary").click()
        expect(profit.locator("tbody")).to_contain_text("Unassigned")
        profit.get_by_role("button", name="@" + owner).click()
        expect(costs.get_by_label("Group by")).to_have_value("call")
        expect(costs.get_by_label("Account handle")).to_have_value(owner)
        expect(costs.locator("tbody tr")).to_have_count(2)
        verify = section.locator(".ai-box > details").filter(has=page.locator("summary", has_text="Verify costs and chat P95"))
        verify.locator("summary").click()
        expect(verify).to_contain_text("Missing or unconfirmed admission")
        cutoff = datetime.fromtimestamp((now - 600000) / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
        verify.get_by_label("Optional cutoff in UTC").fill(cutoff)
        verify.get_by_role("button", name="Refresh comparison").click()
        expect(verify).to_contain_text("First text P95 change (after minus before) -0.740 s")
        expect(verify).to_contain_text("Agent stages on the last completed attempt")
        expect(verify).to_contain_text("To first model request")
        expect(verify).to_contain_text("P95 is the slowest case")
        expect(verify).to_contain_text("no valid sample")
        with page.expect_download() as exported:
            verify.get_by_role("button", name="Download coverage and latency summary").click()
        summary = exported.value.path().read_text()
        assert all(v not in summary for v in (owner, 'fixture', 'job/', 'sample/direct', 'matchedUSD', 'Gateway'))
        stats = json.loads(summary)
        assert stats['ledgerCalls']['calls'] == 2 and stats['ledgerCalls']['sources']['missing'] == 1
        assert stats['timing']['chat']['delta'] == -740 and stats['timing']['agent']['delta'] is None
        assert stats['timing']['source'] == 'manual'
        available = verify.get_by_role("button", name="Rescan monthly costs")
        if available.count():
            available.click()
            expect(verify).to_contain_text("Running · Answered windows 0 / 0")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        verify.locator("summary").click()
        plans = section.locator(".ai-box > details").filter(has=page.locator("summary", has_text="Plan margins at current prices"))
        plans.locator("summary").click()
        expect(plans.locator("tbody")).to_contain_text("No price set")
        expect(plans.locator("tbody")).to_contain_text("Metering incomplete")
        with sqlite3.connect(db_path) as db:
            db.execute("INSERT OR REPLACE INTO pricing VALUES('Plus',1723)")
            db.execute("INSERT INTO finance_models(work,quote) VALUES('job/2',1500000000)")
        plans.get_by_label("Target margin (%)").fill("25")
        expect(plans.locator("tbody")).to_have_count(0)
        plans.get_by_role("button", name="Recalculate plans").click()
        expect(plans.locator("tbody")).to_contain_text("$17.23")
        expect(plans.locator("tbody")).to_contain_text("$2.00")
        expect(plans.locator("tbody")).to_contain_text("Includes OmniRoute estimates")
        expect(plans.locator("tbody")).to_contain_text("Below target")
        expect(plans.get_by_role("status")).to_contain_text("Target margin 25%")
        with sqlite3.connect(db_path) as db:
            db.execute("DELETE FROM pricing WHERE plan='Plus'")
            db.execute("DELETE FROM finance_models WHERE work='job/2'")
        plans.locator("summary").click()
        statement = section.locator(".ai-box > details").filter(has=page.locator("summary", has_text="Reconcile monthly statement"))
        statement.locator("summary").click()
        expect(statement.locator(".ai-stats")).to_contain_text("Missing fees1")
        expect(statement).to_contain_text("Ledger entries with reported cache reads 0 / 2")
        statement.get_by_role("button", name="Input and output recorded without cache validation").click()
        expect(costs.get_by_label("Missing price reason")).to_have_value("legacyUsage")
        expect(costs.locator("tbody tr")).to_have_count(1)
        expect(costs.locator("tbody tr")).to_contain_text("job/2")
        expect(costs.locator("tbody tr")).to_contain_text("Ledger without reservation")
        day = datetime.fromtimestamp(now / 1000, timezone.utc).date()
        csv = "provider,transaction_id,day_utc,kind,amount_usd,fee_usd\n" + f"web,demo-sale,{day},income,12.50,0.45"
        statement.get_by_label("Fee statement CSV").set_input_files(
            {"name": "ledger.csv", "mimeType": "text/csv", "buffer": csv.encode()})
        statement.get_by_role("button", name="Preview matches").click()
        expect(statement.get_by_text("New fee", exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        with page.expect_response(lambda r: "/api/admin/ai?month=" in r.url and r.request.method == "GET") as refreshed:
            statement.get_by_role("button", name="Record missing fees").click()
        assert refreshed.value.ok
        expect(statement.locator("input")).to_have_count(0)
        statement.locator("summary").click()
        expect(statement.locator(".ai-stats")).to_contain_text("Missing fees0")
        expect(statement.get_by_text("$0.45 · Imported", exact=True)).to_be_visible()
        assert "demo-sale" not in statement.inner_text()
        quota.locator("summary").click()
        expect(quota.get_by_role("button",name="Limit to combos · Starter")).to_be_disabled()
        expect(quota).to_contain_text("A combo can still select a paid member")
        quota.get_by_label("Pool ID").fill("trial")
        quota.get_by_label("Free allowance").fill("2")
        quota.get_by_label("Already used this cycle").fill("0")
        quota.get_by_label("sample/direct").check()
        with page.expect_response(lambda r: r.url.endswith("/api/admin/finance") and r.request.method == "POST") as saved:
            quota.get_by_role("button", name="Add pool").click()
        assert saved.value.ok
        expect(quota.get_by_text("trial · Ready · Requests", exact=True)).to_be_visible()
        quota.get_by_label("Pause calls").check()
        quota.get_by_role("button", name="Save limit").click()
        expect(quota.get_by_text("trial · Paused · Requests", exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        # An eligible test plan can opt in and out without changing the other pools.
        with sqlite3.connect(db_path) as db:
            db.execute("INSERT OR IGNORE INTO ai_models VALUES('chat','Gateway',1,1,NULL,NULL)")
            db.execute("INSERT OR REPLACE INTO ai_access VALUES('Starter','chat','chat',1)")
            roster = {"targets":[{"model":"mock/next", "fingerprint":"a"*64, "routes":["chat"], "windows":[]}],
                      "lab":{"token":"b"*64, "globalFallback":False,"fallbackOff":False}}
            db.execute("INSERT OR REPLACE INTO evaluation_status VALUES(1,?,?)",(int(time()*1000),json.dumps(roster)))
        quota.get_by_role("button",name="Refresh pools").click()
        limit = quota.get_by_role("button",name="Limit to combos · Starter")
        expect(limit).to_be_enabled()
        limit.click()
        undo = quota.get_by_role("button",name="Remove combo limit · Starter")
        expect(undo).to_be_enabled()
        with sqlite3.connect(db_path) as db:
            assert db.execute("SELECT plan FROM combo_only_plans").fetchall() == [("Starter",)]
        undo.click()
        expect(limit).to_be_enabled()
        with sqlite3.connect(db_path) as db:
            assert db.execute("SELECT count(*) FROM combo_only_plans").fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM audit WHERE action='finance-comboOnly'").fetchone() == (2,)
            db.execute("DELETE FROM evaluation_status")
        exercise_prices(page, section, db_path)
        page.locator("#lang").click()
        page.locator("#adminNav").click()
        # Arabic labels are also exercised via the same authenticated UI.
        if not section.get_by_text("الحصص المجانية وحدود المزوّدين", exact=True).count():
            section.get_by_role("button", name="الذكاء والتكلفة", exact=True).click()
        review = section.locator(".ai-box > details").filter(has=page.locator("summary", has_text="مراجعة التشغيل"))
        review.locator("summary").click()
        expect(review).to_contain_text("التكلفة والتحصيل بالدولار")
        expect(review).to_contain_text("تنفيذ غير مؤكد")
        expect(review).to_contain_text("إعادة التحكم للإيجنت")
        expect(review).to_contain_text("يحتاج قياسًا على الجهاز")
        expect(review).to_contain_text("متصفح iOS")
        expect(review).to_contain_text("تقارير المصري الاختيارية")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        review.locator("summary").click()
        section.get_by_text("الحصص المجانية وحدود المزوّدين", exact=True).click()
        expect(section.get_by_text("trial · متوقفة · طلبات", exact=True)).to_be_visible()
        expect(section).to_contain_text("إنشاء الصور والفيديو والأدوات الخارجية")
        section.get_by_text("ربحية الباقات بالسعر الحالي", exact=True).click()
        expect(section.get_by_label("الهامش المستهدف ٪")).to_be_visible()
        expect(section.get_by_text("أقل سعر للهامش المستهدف", exact=True)).to_be_visible()
        section.get_by_text("مطابقة كشف الشهر", exact=True).click()
        expect(section.get_by_text("$0.45 · كشف", exact=True)).to_be_visible()
        expect(section.get_by_text("قيود بتفاصيل كاش مسجّلة 1 / 2")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        browser.close()
        print("OK — finance drill-down, signed statement and fees, incomplete profits, shared pool and pause, Arabic and English, access control")


with TemporaryDirectory(prefix="finance-center-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"https://127.0.0.1:{port}"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=127.0.0.1", "-keyout", "local.key", "-out", "local.crt"],
                   cwd=temp, check=True, stderr=subprocess.DEVNULL)
    preload = Path(temp) / "finance-fixture.mjs"
    preload.write_text("""
      import http from 'node:http';
      import https from 'node:https';
      import {readFileSync} from 'node:fs';
      const read=file=>readFileSync(new URL(file,import.meta.url));
      http.createServer=listener=>https.createServer({key:read('local.key'),cert:read('local.crt')},listener);
      globalThis.fetch=async()=>{throw Error('No external requests in finance tests')};
    """)
    db_path = Path(temp) / "finance.sqlite"
    settings = dict(PATH=os.environ["PATH"], PORT=str(port), LORD_NOVNC_ROOT=temp, DB_PATH=str(db_path), APP_ORIGIN=origin, PLATFORM_ADMIN_ID="fixture",
                    LORD_TENANT_LIVE="1", LORD_PRIVATE_BROWSER="1", LORD_TENANT_OWNERS="*", LORD_TENANT_KEY="x" * 32)
    settings["BILLING_ADAPTER_SECRET"] = secrets.token_hex(32)
    server = subprocess.Popen(["node", "--import", str(preload), "server.mjs"], env=settings)
    try:
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("Fixture unavailable")
            try:
                socket.create_connection(("127.0.0.1", port), timeout=.25).close()
                break
            except OSError:
                sleep(.1)
        check(origin, db_path, settings["BILLING_ADAPTER_SECRET"])
    finally:
        server.terminate()
        server.wait(timeout=10)
