"""Exercise the local-only Lord Apps flows on a disposable account."""
from playwright.sync_api import expect


def check_local_apps(page):
    app = page.locator("dialog.lord-apps")
    page.locator("#launchApps").click()
    expect(app.locator("[data-local]")).to_have_count(4)
    search = app.get_by_role("searchbox")
    search.fill("فاتورة")
    expect(app.locator("[data-local]")).to_have_count(1)
    search.fill("")
    def enter(name):
        app.locator('[data-local="' + name + '"]').click()
        expect(app.locator("h2")).to_have_text(name)
        assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    def back():
        app.locator(".apps-bar button").first.click()
    def file(name, value):
        return {"name": name, "mimeType": "text/plain", "buffer": value.encode()}
    def download(button):
        with page.expect_download() as transfer:
            button.click()
        return transfer.value.path().read_bytes()
    preview = app.locator(".apps-preview")
    inputs = app.locator(".apps-form input")
    primary = app.locator(".apps-form + .apps-actions button").first
    sent = []
    def inspect(request):
        if request.method == "POST" and request.post_data_buffer:
            sent.append(request.post_data_buffer)
    page.on("request", inspect)
    try:
        enter("Private Mode")
        inputs.first.set_input_files(file("private.txt", "PRIVATE-MARKER • 01001234567 • test@example.org"))
        app.locator(".apps-form textarea").fill("PRIVATE-MARKER")
        primary.click()
        expect(preview.locator("textarea")).to_have_value("████ • ████ • ████")
        exported = download(preview.locator("button"))
        assert b"PRIVATE-MARKER" not in exported and b"test@example.org" not in exported
        app.locator(".apps-form + .apps-actions button").last.click()
        expect(preview.locator("textarea")).to_have_count(0)
        back()

        enter("Document Intelligence")
        inputs.first.set_input_files(file("invoices.csv", "رقم الفاتورة,العملة,الإجمالي\n001,EGP,١٠٫٥٠"))
        inputs.last.set_input_files(file("payments.csv", "payment_id,invoice_id,currency,paid,status\nPAYMENT-MARKER,001,EGP,3.50,paid"))
        primary.click()
        expect(preview).to_contain_text("7.00")
        exported = download(preview.locator("button").first)
        assert b"PAYMENT-MARKER" in exported and b"7.00" in exported
        back()

        enter("Creator Studio")
        inputs.nth(0).fill("Local brand")
        inputs.nth(1).fill("Subscribe")
        app.locator(".apps-form .apps-actions button").first.click()
        inputs.nth(3).fill("CREATOR-MARKER")
        app.locator(".apps-form textarea").fill("Hello")
        app.locator("input[type=number]").fill("3")
        primary.click()
        expect(preview.locator("canvas")).to_have_attribute("width", "1080")
        assert b"CREATOR-MARKER" in download(preview.locator("button").nth(1))
        assert b"00:00:03,000" in download(preview.locator("button").nth(2))
        if page.evaluate("typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream && MediaRecorder.isTypeSupported('video/webm')"):
            app.locator(".apps-form + .apps-actions button").last.click()
            expect(preview.locator("video")).to_be_visible(timeout=20000)
            assert download(preview.locator("button"))[:4] == bytes.fromhex("1a45dfa3")
        back()
        enter("Creator Studio")
        expect(inputs.first).to_have_value("Local brand")
        expect(inputs.nth(3)).to_have_value("")
        app.locator(".apps-form .apps-actions button").last.click()
        expect(inputs.first).to_have_value("")
        back()

        enter("App Builder Pro")
        inputs.first.fill("My shop")
        inputs.last.fill("EGP")
        primary.click()
        project = download(preview.locator("button"))
        assert b"node:sqlite" in project and b"My shop" in project
        assert not any(b"PRIVATE-MARKER" in x or b"PAYMENT-MARKER" in x or b"CREATOR-MARKER" in x for x in sent)
        expect(page.locator("#prompt")).to_have_value("")
    finally:
        page.remove_listener("request", inspect)
        page.keyboard.press("Escape")
        expect(app).not_to_be_visible()


def check_collaboration(owner, peer):
    """Two authenticated people invite, co-edit, resolve a race, and review."""
    import re
    def exact(options):
        return re.compile("^(" + options + ")$")
    def click(area, labels):
        area.get_by_role("button", name=exact(labels)).click(timeout=9000)
    def panel(page):
        page.locator("#openStudio").click()
        dialog = page.locator("dialog.suite-dialog")
        click(dialog, "مساحات الشركات|Business workspace")
        return dialog.locator(".team-panel").first
    def field(area, labels):
        return area.get_by_label(exact(labels))
    def members(area):
        area.locator("summary").first.click()
    def maintext(area):
        return field(area, "نص المستند|Document text")

    a = panel(owner)
    field(a, "اسم المساحة الجديدة|New workspace name").fill("Editorial")
    click(a, "إنشاء مساحة|Create workspace")
    members(a)
    field(a, "معرّف لورد|Lord handle").fill("browser_team_peer")
    a.locator("select").first.select_option("editor")
    click(a, "دعوة|Invite")
    expect(a.locator("summary").first).to_contain_text("2 /")
    click(a, "مستند جديد|New document")
    field(a, "عنوان المستند|Document title").fill("Draft")
    maintext(a).fill("One\nTwo")
    click(a, "حفظ للفريق|Save to workspace")
    expect(a).to_contain_text("v1")
    assert a.evaluate("e => e.scrollWidth <= e.clientWidth + 1")

    b = panel(peer)
    click(b, "قبول الدعوة|Accept invitation")
    click(b, "Draft")
    expect(maintext(b)).to_have_value("One\nTwo")
    maintext(b).fill("My unsaved change")
    a.get_by_text(exact("بحث واستبدال|Find & replace")).click()
    field(a, "البحث عن|Find").fill("One")
    field(a, "الاستبدال بـ|Replace with").fill("1")
    click(a, "استبدال الكل|Replace all")
    expect(maintext(a)).to_have_value("1\nTwo")
    click(a, "حفظ للفريق|Save to workspace")
    expect(a).to_contain_text("v2")

    click(b, "حفظ للفريق|Save to workspace")
    expect(b.locator("pre").first).to_have_text("1\nTwo")
    expect(maintext(b)).to_have_value("My unsaved change")
    maintext(b).fill("1\nTwo\nMy unsaved change")
    b.get_by_role("button", name=re.compile("دمجت|merged")).click()
    click(b, "حفظ للفريق|Save to workspace")
    expect(b.locator("summary").first).to_be_visible()
    expect(b).to_contain_text("v3")
    click(a, "Editorial")
    click(a, "Draft")
    expect(maintext(a)).to_have_value("1\nTwo\nMy unsaved change")
    click(a, "اعتماد v3|Approve v3")
    expect(a).to_contain_text(re.compile("مُعتمد|Approved"))
    a.get_by_text(exact("الإصدارات السابقة|Version history")).click()
    click(a, "مقارنة v1|Compare v1")
    click(a, "استعادة كإصدار جديد|Restore as new version")
    expect(a).to_contain_text("v4")
    expect(maintext(a)).to_have_value("One\nTwo")
    assert a.evaluate("e => e.scrollWidth <= e.clientWidth + 1")
    owner.keyboard.press("Escape")
    peer.keyboard.press("Escape")


if __name__ == "__main__":
    import os
    import socket
    import subprocess
    import tempfile
    import time
    from pathlib import Path
    from playwright.sync_api import sync_playwright
    from urllib.request import urlopen
    with tempfile.TemporaryDirectory(prefix="lord-apps-") as tmp:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        origin = "http://127.0.0.1:" + str(port)
        env = {**os.environ, "PORT": str(port), "APP_ORIGIN": origin, "DB_PATH": str(Path(tmp) / "db.sqlite"),
               "CHAT_GATEWAY_KEY": "", "CHAT_MODEL": ""}
        server = subprocess.Popen(["node", "server.mjs"], env=env)
        try:
            for _ in range(150):
                try:
                    urlopen(origin + "/health", timeout=1).close()
                    break
                except OSError:
                    time.sleep(.2)
            else:
                raise RuntimeError("Lord test server not ready")
            with sync_playwright() as p:
                b = p.chromium.launch(executable_path=os.environ.get("CHROME_BIN", "/usr/bin/chromium"),
                    args=["--no-sandbox", "--disable-gpu", "--disable-software-rasterizer", "--no-zygote"])
                page = b.new_page(viewport={"width":390,"height":844}, locale="ar-EG", accept_downloads=True)
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(origin + "/#signup")
                page.locator("#handle").fill("browser_local_apps")
                page.locator("#password").fill("synthetic-password")
                page.locator("#authGo").click()
                expect(page.locator("#desk")).to_be_visible(timeout=20000)
                import sqlite3
                import time
                with sqlite3.connect(env['DB_PATH']) as db:
                    uid=db.execute("SELECT id FROM users WHERE handle='browser_local_apps'").fetchone()[0]
                    at=int(time.time()*1000)
                    db.execute("INSERT INTO work VALUES(?,?,?,?,?,?)",('prior',uid,'agent','Check invoices','Done',at))
                    db.execute("INSERT INTO agent_jobs VALUES(?,?,?,?,?)",('prior',uid,'complete',at,at))
                page.locator('#openStudio').click()
                tools=page.locator('dialog.suite-dialog')
                tools.get_by_role('button',name='مراقبة المصادر',exact=True).click()
                expect(tools.get_by_text('Research Watch',exact=False).first).to_be_visible()
                tools.get_by_role('button',name='الجدول',exact=True).click()
                tools.get_by_text('كرّر مهمة ناجحة',exact=True).click()
                expect(tools.get_by_label('راجع تعليمات العملية',exact=True)).to_have_value('Check invoices')
                import datetime
                target=(datetime.datetime.now()+datetime.timedelta(hours=4)).strftime('%Y-%m-%dT%H:%M')
                tools.locator('input[type="datetime-local"]').fill(target)
                tools.get_by_role('button',name='احفظ الجدول',exact=True).click()
                expect(tools.locator('strong').filter(has_text='Check invoices')).to_be_visible()
                tools.get_by_role('button',name='إغلاق',exact=True).click()
                check_local_apps(page)
                peer = b.new_page(viewport={"width":390,"height":844}, locale="ar-EG")
                peer.on("pageerror", lambda error: errors.append(str(error)))
                peer.goto(origin + "/#signup")
                peer.locator("#handle").fill("browser_team_peer")
                peer.locator("#password").fill("synthetic-password")
                peer.locator("#authGo").click()
                expect(peer.locator("#desk")).to_be_visible(timeout=20000)
                check_collaboration(page, peer)
                assert not errors, errors
                print("Lord Apps and Business workspace browser tests passed")
                b.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
