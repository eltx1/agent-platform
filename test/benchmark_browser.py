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
        page = browser.new_page(locale="en-US", viewport={"width": 360, "height": 780})
        page.set_default_timeout(12500)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda d: d.accept())
        page.goto(origin)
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
        with sqlite3.connect(database) as db:
            lab.update(token="b" * 64, holds=[], globalFallback=False, fallbackOff=False)
            fixture.update(bound="d" * 64, connections=1, canPause=True, usable=["chat"], automatic=True,
                           traffic=dict(ok=12, failed=1, last=now))
            db.execute("UPDATE evaluation_status SET report=?", (json.dumps(dict(lab=lab)),))
        panel.get_by_role("button", name="Refresh", exact=True).click()
        expect(panel).to_contain_text("Emergency fallback for direct calls On")
        expect(panel).to_contain_text("Global fallback after combo failure Off")
        expect(panel).to_contain_text("successful 12")
        expect(panel.get_by_role("button", name="Test & Evaluate")).to_be_disabled()
        panel.get_by_role("button", name="Pause in combos", exact=True).click()
        expect(panel).to_contain_text("Awaiting router confirmation")
        with sqlite3.connect(database) as db:
            assert db.execute("SELECT action,target FROM combo_request").fetchone() == ("suspend", target)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.locator("#lang").click()
        page.locator("#adminNav").click()
        if not section.get_by_text("معمل تقييم الموديلات", exact=True).count():
            section.get_by_role("button", name="الذكاء والتكلفة", exact=True).click()
        section.get_by_text("معمل تقييم الموديلات", exact=True).click()
        expect(section.get_by_role("button", name="اختبر وقيّم", exact=True)).to_be_visible()
        expect(section.get_by_text("استكمال بعد عطل", exact=True)).to_be_visible()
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
    server = subprocess.Popen(["node", "server.mjs"], env={**os.environ, **settings})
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
