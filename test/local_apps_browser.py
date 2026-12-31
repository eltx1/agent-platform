"""Exercise the local-only Lord Apps flows on a disposable account."""
from playwright.sync_api import expect


def only_local(page, origin, errors):
    def guard(route):
        if route.request.url.startswith(origin + '/'):
            return route.continue_()
        errors.append('Unexpected off-host request')
        route.abort()
    page.route('**/*',guard)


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
        inputs.nth(1).set_input_files(file("payments.csv", "payment_id,invoice_id,currency,paid,status\nPAYMENT-MARKER,001,EGP,3.50,paid"))
        primary.click()
        expect(preview).to_contain_text("7.00")
        exported = download(preview.locator("button").first)
        assert b"PAYMENT-MARKER" in exported and b"7.00" in exported
        inputs.nth(2).set_input_files(file("credits.csv", "credit_id,invoice_id,currency,credit_amount,status\nCREDIT-MARKER,001,EGP,7,issued\nCREDIT-HOLD,001,EGP,1,pending"))
        expect(preview.locator("button")).to_have_count(0)
        primary.click()
        expect(preview).to_contain_text("3.50")
        expect(preview.locator("details")).to_have_count(2)
        exported = download(preview.locator("button").first)
        assert b"CREDIT-MARKER" in exported and b"credit_total" in exported
        preview.locator("button").nth(1).click()
        expect(preview.locator("details")).to_have_count(1)
        review = download(preview.locator("button").nth(2))
        assert b"CREDIT-HOLD" in review and b"pendingCredit" in review
        assert b"CREDIT-MARKER" not in review and b"PAYMENT-MARKER" not in review
        preview.locator("button").nth(1).click()
        expect(preview.locator("details")).to_have_count(2)
        inputs.nth(1).set_input_files([])
        primary.click()
        expect(preview).to_contain_text("3.50")
        exported = download(preview.locator("button").first)
        assert b"PAYMENT-MARKER" not in exported and b'"short"' in exported
        assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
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
            check_mixed_video(page, app, preview, download)
        back()
        enter("Creator Studio")
        expect(inputs.first).to_have_value("Local brand")
        expect(inputs.nth(3)).to_have_value("")
        profiles = app.locator(".apps-form select").nth(1)
        profiles.select_option("-1")
        inputs.first.fill("Test Brand Two")
        inputs.nth(3).fill("NEVER-PERSIST-SCRIPT")
        app.locator(".apps-form .apps-actions button").first.click()
        expect(profiles.locator("option")).to_have_count(3)
        profiles.select_option(label="Local brand")
        expect(inputs.nth(1)).to_have_value("Subscribe")
        expect(inputs.nth(3)).to_have_value("NEVER-PERSIST-SCRIPT")
        assert "NEVER-PERSIST-SCRIPT" not in page.evaluate("JSON.stringify(localStorage)")
        app.locator(".apps-form .apps-actions button").last.click()
        expect(inputs.first).to_have_value("Test Brand Two")
        app.locator(".apps-form .apps-actions button").last.click()
        expect(inputs.first).to_have_value("")
        back()

        enter("App Builder Pro")
        inputs.first.fill("My shop")
        inputs.last.fill("EGP")
        primary.click()
        project = download(preview.locator("button"))
        assert b"node:sqlite" in project and b"My shop" in project
        app.locator('[data-template]').select_option('appointments')
        expect(app.locator('[data-column]')).to_have_count(5)
        first = app.locator('[data-column="0"]')
        first.locator('summary').click()
        first.locator('input').first.fill('Client-MARKER')
        primary.click()
        booking = download(preview.locator("button"))
        assert b'Client-MARKER' in booking and b'CREATE TABLE IF NOT EXISTS reservations' in booking
        assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        check_generated_bookings(page, booking)
        assert not any(b"Client-MARKER" in x or b"PRIVATE-MARKER" in x or b"PAYMENT-MARKER" in x or b"CREDIT-" in x or b"CREATOR-MARKER" in x for x in sent)
        expect(page.locator("#prompt")).to_have_value("")
    finally:
        page.remove_listener("request", inspect)
        page.keyboard.press("Escape")
        expect(app).not_to_be_visible()


def check_mixed_video(page, app, preview, download):
    import json
    import shutil
    import subprocess
    import tempfile
    from pathlib import Path
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        print("Mixed-media fixture skipped (requires FFmpeg)")
        return
    with tempfile.TemporaryDirectory(prefix="lord-media-") as tmp:
        paths = [Path(tmp) / f for f in ['red.png', 'green.webm', 'fixture.wav']]
        for path, src, args in zip(paths, ['color=red:s=160x240', 'color=lime:s=160x240', 'anoisesrc=color=white:amplitude=0.03:r=22050:d=3:seed=42'],
                                    [['-frames:v', '1'], ['-t', '2', '-c:v', 'libvpx'], ['-t', '3']]):
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', src, *args, '-threads', '1', str(path)], check=True)
        app.locator('input[type=number]').fill('8')
        box = app.locator('[data-timeline]')
        box.locator('summary').first.click()
        box.locator('input[type=file]').first.set_input_files(paths[:2])
        box.locator('input[type=file]').last.set_input_files(paths[2])
        expect(box.locator('details')).to_have_count(2)
        expect(box.locator('details').first).to_contain_text('4 s')
        assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        app.locator(".apps-form + .apps-actions button").last.click()
        expect(preview.locator("video")).to_be_visible(timeout=40000)
        path = Path(tmp) / 'mixed.webm'
        path.write_bytes(download(preview.locator("button")))
        info = subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',str(path)])
        assert {s['codec_type'] for s in json.loads(info)['streams']} == {'audio','video'}
        pcm = subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(path),'-map','0:a:0','-t','2','-f','u8','-ac','1','-'])
        assert len(pcm)>8000 and max(pcm)-min(pcm)>3
        # Capture streams use variable frame rates. Decode frames in order,
        # avoiding timestamp seeks on WebM downloads without an index.
        data=subprocess.check_output(['ffmpeg','-loglevel','error','-threads','1','-i',str(path),
            '-map','0:v:0','-vf','crop=32:32:340:480,scale=1:1','-pix_fmt','rgb24','-threads','1',
            '-vsync','0','-f','rawvideo','-'])
        samples=[(data[i],data[i+1]) for i in range(0,len(data),3)]
        red=[i for i,(r,g) in enumerate(samples) if r>180 and g<50]
        green=[i for i,(r,g) in enumerate(samples) if g>180 and r<50]
        assert red and green and max(red)<min(green),samples[:50]
        print('Mixed video verified with user-file path, image, clip and separate audio track')


def check_generated_bookings(page, code):
    from pathlib import Path
    import tempfile
    import subprocess
    with tempfile.TemporaryDirectory(prefix='lord-booking-') as tmp:
        path=Path(tmp)/'booking.mjs'
        path.write_bytes(code)
        import os
        process=subprocess.Popen(['node',str(path)],stdout=subprocess.PIPE,text=True,
            env={'PATH':os.environ['PATH'],'HOME':tmp})
        try:
            url=process.stdout.readline().strip()
            keys=dict(process.stdout.readline().split() for _ in range(3))
            assert url.startswith('http://127.0.0.1:')
            browser=page.context.browser.new_page(viewport={'width':390,'height':844},service_workers='block')
            errors=[]
            only_local(browser,url,errors)
            browser.goto(url)
            browser.locator('[name=code]').fill(keys['editor'])
            browser.locator('form[action="/login"] button').click()
            form=browser.locator('form[action="/new"]')
            for i,value in enumerate(['Layla','01001234567','2027-05-01T10:15','order','memo']):
                form.locator('[name=c'+str(i)+']').fill(value)
            form.locator('button').click()
            expect(browser.locator('article')).to_contain_text('Layla')
            expect(browser.locator('article')).to_contain_text('Client-MARKER')
            expect(browser.locator('[action="/archive"]')).to_have_count(0)
            assert browser.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
            assert not errors,errors
            browser.close()
        finally:
            process.terminate()
            process.wait(timeout=10)


def check_collaboration(owner, peer):
    """Two authenticated people invite, co-edit, resolve a race, and review."""
    import hashlib
    import json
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
    field(a, "حالة المراجعة|Review status").select_option("mine")
    click(a, "تصفية|Filter")
    click(a, "Draft")
    expect(maintext(a)).to_have_value("1\nTwo\nMy unsaved change")
    field(a, r"رقم السطر \(اختياري\)|Line number \(optional\)").fill("2")
    click(a, "اعتماد v3|Approve v3")
    expect(a).to_contain_text(re.compile("مُعتمد|Approved"))
    expect(a.locator("pre").first).to_have_text("Two")
    export = "تنزيل النسخة المعتمدة وسجل المراجعة|Export approved revision"
    maintext(a).fill("Local edits")
    expect(a.get_by_role("button", name=exact(export))).to_have_count(0)
    maintext(a).fill("1\nTwo\nMy unsaved change")
    with owner.expect_download() as transfer:
        click(a, export)
    packet = json.loads(transfer.value.path().read_bytes())
    assert packet["revision"] == 3 and packet["review"]["line"] == 2
    assert packet["author"] == "browser_team_peer"
    assert packet["review"]["reviewer"] == "browser_local_apps"
    content = json.dumps(["Draft", "1\nTwo\nMy unsaved change"], separators=(",", ":"))
    assert packet["contentSha256"] == hashlib.sha256(content.encode()).hexdigest()
    a.get_by_text(exact("الإصدارات السابقة|Version history")).click()
    click(a, "مقارنة v1|Compare v1")
    click(a, "استعادة كإصدار جديد|Restore as new version")
    expect(a).to_contain_text("v4")
    expect(maintext(a)).to_have_value("One\nTwo")
    expect(a.get_by_role("button", name=exact(export))).to_have_count(0)
    click(b, "Editorial")
    click(b, "Draft")
    expect(maintext(b)).to_have_value("One\nTwo")
    maintext(b).fill("One\nاثنين")
    maintext(a).fill("أول\nTwo")
    click(a, "حفظ للفريق|Save to workspace")
    expect(a).to_contain_text("v5")
    click(b, "حفظ للفريق|Save to workspace")
    click(b, "معاينة دمج التعديلات|Preview combined edits")
    expect(b.locator("pre").last).to_have_text("أول\nاثنين")
    expect(maintext(b)).to_have_value("One\nاثنين")
    maintext(b).fill("One\nتاني")
    use = "استخدم المسودة المدمجة|Use combined draft"
    click(b, use)
    expect(maintext(b)).to_have_value("One\nتاني")
    expect(b.locator("pre").last).to_have_text("أول\nتاني")
    click(b, use)
    expect(maintext(b)).to_have_value("أول\nتاني")
    expect(b).to_contain_text("v5")
    click(a, "Editorial")
    expect(field(a, "حالة المراجعة|Review status")).to_have_value("mine")
    expect(a.get_by_role("button", name="Draft", exact=True)).to_have_count(0)
    click(b, "حفظ للفريق|Save to workspace")
    expect(b).to_contain_text("v6")
    click(a, "تحديث|Refresh")
    click(a, "Draft")
    expect(maintext(a)).to_have_value("أول\nتاني")
    expect(a.get_by_role("button", name=exact("اعتماد v6|Approve v6"))).to_be_visible()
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
        env = {"PATH":os.environ["PATH"],"HOME":tmp,"PORT": str(port), "APP_ORIGIN": origin,
               "DB_PATH": str(Path(tmp) / "db.sqlite")}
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
                page = b.new_page(viewport={"width":390,"height":844}, locale="ar-EG", accept_downloads=True,service_workers='block')
                errors = []
                only_local(page,origin,errors)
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
                peer = b.new_page(viewport={"width":390,"height":844}, locale="ar-EG",service_workers='block')
                only_local(peer,origin,errors)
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
