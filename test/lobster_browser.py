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
                errors, requests = [], []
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
                        assert data == {"action":"approve","id":"one","revision":"r1"}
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
                button(t("موافقة وبدء المسودة","Approve and start Draft")).click()
                expect(page.locator(".suite-dialog[open] pre").last).to_have_text("second result")
                page.once("dialog",lambda d:d.accept())
                button(t("إنهاء المسار هنا","End workflow here")).click()
                expect(page.get_by_text(t("انتهى المسار","Ended"),exact=True)).to_be_visible()
                assert [d["action"] for d in requests] == ["list","start","list","get","approve","cancel"]
                assert page.locator(".suite-dialog[open]").evaluate("e => e.scrollWidth <= e.clientWidth")
                assert not errors, errors
                page.close()
            browser.close()
        print("PASS Workflows in Arabic and English, resume after close, approve, end, untrusted text")
    finally:
        web.terminate()
        web.wait(timeout=15)
