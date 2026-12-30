"""Run the real finance API and admin UI against a disposable SQLite database.
No paid connection, operator profile, or external service is required.
"""
from hashlib import scrypt
from pathlib import Path
from tempfile import TemporaryDirectory
from time import sleep, time
import os
import secrets
import socket
import sqlite3
import subprocess
from playwright.sync_api import expect, sync_playwright


def check(origin, db_path):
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
    with sync_playwright() as p:
        user = p.request.new_context(base_url=origin, ignore_https_errors=True, extra_http_headers={"Origin": origin})
        assert user.post("/api/register", data={"handle": "member_f", "password": password}).ok
        assert user.get("/api/admin/finance").status == 403
        assert user.post("/api/admin/finance", data={"action": "strict"}).status == 403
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
        quota.locator("summary").click()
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
        page.locator("#lang").click()
        page.locator("#adminNav").click()
        # Arabic labels are also exercised via the same authenticated UI.
        if not section.get_by_text("الحصص المجانية وحدود المزوّدين", exact=True).count():
            section.get_by_role("button", name="الذكاء والتكلفة", exact=True).click()
        section.get_by_text("الحصص المجانية وحدود المزوّدين", exact=True).click()
        expect(section.get_by_text("trial · متوقفة · طلبات", exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors, errors
        browser.close()
        print("OK — finance drill-down, incomplete profits, shared pool and pause, Arabic and English, access control")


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
        check(origin, db_path)
    finally:
        server.terminate()
        server.wait(timeout=10)
