"""Mobile Lord Skills check using a disposable server and real authenticated ratings."""
import os
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


with tempfile.TemporaryDirectory(prefix="skills-ui-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {**os.environ, "PORT": str(port), "APP_ORIGIN": origin, "DB_PATH": str(Path(temp) / "test.sqlite"),
           "AGENT_WORKER_MODE": "external", "AGENT_EXTENDED_PROTOCOL": "1", "CHAT_GATEWAY_KEY": "", "CHAT_MODEL": ""}
    web = subprocess.Popen(["node", "server.mjs"], env=env)
    try:
        for _ in range(80):
            try:
                urllib.request.urlopen(origin + "/health", timeout=1).close()
                break
            except urllib.error.URLError:
                time.sleep(.1)
        else:
            raise RuntimeError("Local web fixture did not start")
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.getenv("CHROME_BIN", "/usr/bin/chromium"), args=["--no-sandbox"])
            page = browser.new_page(viewport={"width": 360, "height": 760}, locale="ar-EG")
            page.set_default_timeout(7000)
            errors, requests = [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("request", lambda req: requests.append(req.post_data_json) if req.url.endswith("/api/skill-library") else None)
            page.goto(origin + "/#signup")
            page.locator("#handle").fill("marketplace_member")
            page.locator("#password").fill("synthetic-password")
            page.locator("#authGo").click()
            expect(page.locator("#desk")).to_be_visible()
            tools = page.locator("dialog.suite-dialog")
            cards = tools.locator(".lord-card")

            def open_skills():
                page.locator("#openStudio").click()
                tools.get_by_role("button", name="Lord Skills", exact=True).click()
                expect(cards).to_have_count(18)

            def document_capability(route):
                if route.request.method != "GET":
                    return route.continue_()
                response = route.fetch()
                data = response.json()
                data["engine"]["acpSource"] = True
                route.fulfill(response=response, json=data)

            page.route("**/api/studio", document_capability)
            open_skills()
            tools.get_by_text("إضافة نص ملف للمهارة", exact=True).click()
            tools.get_by_label("ملف للمهارة", exact=True).set_input_files(
                {"name": "test.txt", "mimeType": "text/plain", "buffer": b"Previous draft extract"})
            consent = tools.get_by_label("ضمّ النص الحالي عند تشغيل البطاقة", exact=True)
            consent.check()
            expect(consent).to_be_checked()
            brief = tools.get_by_label("أدخل طلبك ثم اضغط تشغيل بجوار المهارة", exact=True)
            original = "عايز أحسب نقطة التعادل للمشروع الجديد"
            brief.fill(original)
            tools.get_by_role("button", name="اقترح مهارة لطلبي", exact=True).click()
            proposed = tools.get_by_role("button", name="نقطة التعادل · Lord AI")
            expect(proposed).to_be_visible()
            proposed.click()
            expect(brief).to_have_value(original)
            expect(consent).not_to_be_checked()
            assert [r["action"] for r in requests] == ["catalog"]
            brief.fill("")
            consent.check()
            query = tools.get_by_label("تصفية المهارات", exact=True)
            query.fill("مُصَاريف التعادل")
            expect(cards).to_have_count(1)
            cards.locator(".skill-rating summary").click()
            cards.get_by_label("تقييمك من ٥", exact=True).select_option("4")
            cards.get_by_role("button", name="احفظ التقييم").click()
            expect(cards.locator(".skill-rating")).to_contain_text("تم حفظ تقييمك")
            cards.locator(".skill-example summary").click()
            example = cards.locator(".skill-example p").text_content()
            assert "١٢٠٠٠" in example
            assert tools.evaluate("el=>el.scrollWidth<=el.clientWidth")
            cards.get_by_role("button", name="استخدم المثال").click()
            brief = tools.get_by_label("أدخل طلبك ثم اضغط تشغيل بجوار المهارة", exact=True)
            expect(brief).to_have_value(example)
            expect(consent).not_to_be_checked()
            expect(tools.get_by_role("button", name="تشغيل المهارة المختارة", exact=True)).to_be_visible()
            brief.fill("مسودة")
            page.once("dialog", lambda dialog: dialog.dismiss())
            cards.get_by_role("button", name="استخدم المثال").click()
            expect(brief).to_have_value("مسودة")
            assert [r["action"] for r in requests] == ["catalog", "rate"]
            assert set(requests[-1]) == {"action", "id", "sha", "stars"}
            # Exercise explicit handoff, keeping the paid run behind a local fixture.
            voted_id = requests[-1]["id"]
            page.route("**/api/skill-library", lambda route: route.fulfill(json={"review": True}), times=1)
            with page.expect_request("**/api/skill-library") as task:
                tools.get_by_role("button", name="تشغيل المهارة المختارة", exact=True).click()
            body = task.value.post_data_json
            assert set(body) == {"id", "action", "request", "title"}
            assert (body["id"], body["action"], body["title"]) == (voted_id, "run", "مسودة")
            expect(cards).to_have_count(0)
            page.keyboard.press("Escape")
            page.locator("#lang").click()
            open_skills()
            tools.get_by_label("Sort skills", exact=True).select_option("top")
            mine = tools.get_by_label("My ratings", exact=True)
            mine.select_option("favorites")
            expect(cards).to_have_count(1)
            mine.select_option("all")
            expect(cards.first).to_contain_text("Break-even analysis")
            expect(cards.first.locator(".skill-rating summary")).to_contain_text("4.0 / 5")
            tools.get_by_label("Filter skills", exact=True).fill("break even")
            expect(cards).to_have_count(1)
            cards.locator(".skill-rating summary").click()
            cards.get_by_label("Your rating out of 5", exact=True).select_option("5")
            cards.get_by_role("button", name="Save rating").click()
            expect(cards.locator(".skill-rating summary")).to_contain_text("5.0 / 5 · Ratings 1")
            cards.get_by_role("button", name="Remove rating").click()
            expect(cards.locator(".skill-rating summary")).to_contain_text("No ratings yet")
            assert tools.evaluate("el=>el.scrollWidth<=el.clientWidth")
            assert not errors, errors
            browser.close()
            print("PASS bilingual mobile catalog, Arabic search, rating edits, removal, sort and safe example handoff")
    finally:
        if web.poll() is None:
            web.terminate()
            web.wait(timeout=8)
