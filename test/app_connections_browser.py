"""Local server, private SQLite and synthetic OAuth and service endpoints. Run with CHROME_BIN."""
import os
import socket
import subprocess
import tempfile
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


with tempfile.TemporaryDirectory(prefix="app-links-ui-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"https://127.0.0.1:{port}"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=127.0.0.1", "-keyout", "local.key", "-out", "local.crt"],
                   cwd=temp, check=True, stderr=subprocess.DEVNULL)
    preload = Path(temp) / "connections.mjs"
    preload.write_text("""
      import http from 'node:http';
      import https from 'node:https';
      import {readFileSync} from 'node:fs';
      const read=file=>readFileSync(new URL(file,import.meta.url));
      http.createServer=listener=>https.createServer({key:read('local.key'),cert:read('local.crt')},listener);
      globalThis.fetch=async (url,opts)=>{
        const {hostname,pathname,searchParams}=new URL(url);
        const json=Response.json.bind(Response);
        if(hostname==='oauth2.googleapis.com'&&pathname==='/token'){
          return json({access_token:'fixture-access-token',token_type:'Bearer',scope:'https://www.googleapis.com/auth/'+opts.body.get('code')});
        }
        if(hostname==='api.github.com'&&pathname==='/repos/example/demo/contents/')
          return json([{name:'demo.txt',type:'file',path:'demo.txt'}]);
        if(hostname==='api.github.com'&&pathname==='/repos/example/demo/contents/demo.txt')
          return json({path:'demo.txt',content:Buffer.from('Public fixture').toString('base64'),type:'file',sha:'abc',encoding:'base64',size:14});
        if(opts.headers.Authorization!=='Bearer fixture-access-token')throw Error();
        if(hostname==='api.notion.com'&&pathname==='/v1/search')
          return json({results:[{properties:{page:{type:'title',title:[{plain_text:'Sample private page'}]}}}]});
        if(hostname==='www.googleapis.com'&&pathname==='/calendar/v3/calendars/primary/events')
          return json({items:[{summary:'Weekly review'}]});
        if(hostname==='www.googleapis.com'&&pathname==='/drive/v3/files'){
          const kind=searchParams.get('q').includes('spreadsheet')?'spreadsheet':'document';
          return json({files:[{name:'Example '+kind,id:kind}]});
        }
        if(hostname==='www.googleapis.com'&&pathname.startsWith('/drive/v3/files/')){
          const id=pathname.split('/')[4];
          if(pathname.endsWith('/export'))return new Response('Preview '+id);
          return json({name:'Example '+id,mimeType:'application/vnd.google-apps.'+id});
        }
        if(hostname==='gmail.googleapis.com'){
          if(pathname.endsWith('/profile'))return new Response('expired-test',{status:401});
          if(pathname.endsWith('messages'))return json({messages:[{id:'abc'}]});
          return json({payload:{headers:[{name:'Subject',value:'Weekly report'}],mimeType:'text/plain',
            body:{data:Buffer.from('Message preview').toString('base64url')}}});
        }
        throw Error('External network disabled');
      };
    """)
    env = dict(PATH=os.environ["PATH"], PORT=str(port), APP_ORIGIN=origin, DB_PATH=str(Path(temp) / "private.sqlite"),
               LORD_CONNECTION_KEY="test-" * 8, LORD_GOOGLE_ID="fixture", LORD_GOOGLE_SECRET="test-secret",
               AGENT_WORKER_MODE="external")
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

                page = browser.new_page(ignore_https_errors=True, service_workers="block",
                                        viewport={"width": 360 if lang == "ar" else 1060, "height": 820},
                                        locale=t("ar-EG", "en-US"))
                page.set_default_timeout(5000)
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(origin + "/#signup")
                page.locator("#handle").fill("connection_ui_" + lang)
                page.locator("#password").fill("synthetic-password")
                page.locator("#authGo").click()
                expect(page.locator("#desk")).to_be_visible()
                page.locator("#openStudio").click()
                tools = page.locator("dialog.suite-dialog")
                tools.get_by_role("button", name=t("الربط", "Connections"), exact=True).click()
                area = tools.locator(".connection-directory")
                cards = area.locator("details")
                expect(cards).to_have_count(18)
                assert cards.evaluate_all("items=>items.map(el=>el.dataset.connection)") == [
                    "gmail", "drive", "github", "sheets", "docs", "calendar", "onedrive", "telegram", "slack",
                    "discord", "notion", "wordpress", "shopify", "woocommerce", "analytics", "googleads", "metaads", "admanager"]
                search = area.locator("input[type=search]")
                search.fill("discord")
                expect(area.locator("details:visible")).to_have_count(1)
                search.fill("")
                if os.getenv("APP_EVIDENCE"):
                    tools.screenshot(path=os.path.join(os.environ["APP_EVIDENCE"], "connections-" + lang + ".png"))

                def select(name):
                    card = area.locator('[data-connection="' + name + '"]')
                    if not card.evaluate("el=>el.open"):
                        card.locator("summary").click()
                    assert tools.evaluate("el=>el.scrollWidth<=el.clientWidth")
                    return card

                def connect(name, scope):
                    card = select(name)
                    card.get_by_text(t("بدء الربط", "Start linking"), exact=True).click()
                    link = card.get_by_role("link").first.get_attribute("href")
                    from urllib.parse import urlsplit, parse_qs, urlencode
                    q = parse_qs(urlsplit(link).query)
                    assert q["scope"] == ["https://www.googleapis.com/auth/" + scope]
                    assert q["redirect_uri"][0].startswith(origin + "/api/sources/callback/")
                    callback = browser.new_page(ignore_https_errors=True)
                    callback.goto(q["redirect_uri"][0] + "?" + urlencode({"code": scope, "state": q["state"][0]}))
                    receipt = callback.locator("h2").inner_text()
                    callback.close()
                    card.get_by_label(t("كود الربط","Link code")).fill(receipt)
                    card.get_by_text(t("تأكيد الربط", "Confirm link"), exact=True).click()
                    expect(card).not_to_have_attribute("open", "")
                    return select(name)

                mail = connect("gmail", "gmail.readonly")
                mail.get_by_text(t("بحث","Search"), exact=True).click()
                mail.get_by_text("Weekly report", exact=True).click()
                expect(mail.locator("pre")).to_have_text("Message preview")
                mail.get_by_text(t("اختبر الاتصال","Check connection"),exact=True).click()
                expect(mail.get_by_text(t("أعد ربط الحساب لتجديد الصلاحيات.","Reconnect to renew access."),exact=True)).to_be_visible()
                expect(mail.locator("pre")).to_have_count(0)
                expect(mail.get_by_text("Weekly report",exact=True)).to_have_count(0)
                connect("drive","drive.readonly")
                access=area.locator("[data-connection-filter]")
                access.select_option("linked")
                expect(area.locator("details:visible")).to_have_count(4)
                expect(area.locator(":scope > small[role=status]")).to_contain_text(
                    t("تفويضات محفوظة 2","Saved connections 2"))
                access.select_option("unused")
                expect(area.locator("details:visible")).to_have_count(3)
                access.select_option("all")
                for name, kind in [("sheets","spreadsheet"),("docs","document")]:
                    card = select(name)
                    card.get_by_text(t("بحث","Search"),exact=True).click()
                    card.get_by_text("Example "+kind, exact=True).click()
                    expect(card.locator("pre")).to_have_text("Preview "+kind)
                github = select("github")
                expect(area.locator('[data-connection="docs"] pre')).to_have_count(0)
                github.locator("input[placeholder='owner/repository']").fill("example/demo")
                github.get_by_text(t("تصفح الكود","Browse code"), exact=True).click()
                github.get_by_text("demo.txt", exact=True).click()
                expect(github.locator("pre")).to_have_text("Public fixture")
                cal = connect("calendar","calendar.events.readonly")
                cal.get_by_text(t("قراءة ومعاينة","Read and preview"), exact=True).click()
                expect(cal.locator("pre")).to_contain_text("Weekly review")
                for name in ("slack","telegram"):
                    card = select(name)
                    card.get_by_text(t("فحص الربط","Check connection"),exact=True).click()
                    expect(card.locator("p")).to_contain_text(t("إعداد البوت","operator must set up"))
                expect(cal.locator("pre")).to_have_count(0)
                notion = select("notion")
                notion.locator("input[type=password]").fill("discard")
                notion.locator("input[type=checkbox]").check()
                select("calendar")
                select("notion")
                expect(notion.locator("input[type=password]")).to_have_value("")
                expect(notion.locator("input[type=checkbox]")).not_to_be_checked()
                notion.locator("input[type=password]").fill("fixture-access-token")
                notion.locator("input[type=checkbox]").check()
                notion.get_by_text(t("اختبار وحفظ الربط","Test and save connection"),exact=True).click()
                expect(notion.locator("summary")).to_contain_text(t("تفويض محفوظ","Saved access"))
                select("notion").get_by_text(t("قراءة ومعاينة","Read and preview"), exact=True).click()
                expect(notion.locator("pre")).to_contain_text("Sample private page")
                notion.get_by_text(t("فصل الحساب محليًا","Disconnect locally"), exact=True).click()
                expect(notion.locator("summary")).to_contain_text(t("ربط الحساب","Connect"))
                access.select_option("disconnected")
                expect(area.locator("details:visible")).to_have_count(1)
                expect(notion).to_be_visible()
                assert not errors, errors
                page.close()
                print("PASS",lang,"18 entries, scoped consent, previews, channel setup, token removal")
            browser.close()
    finally:
        web.terminate()
        web.wait(timeout=8)
