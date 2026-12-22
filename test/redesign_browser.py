"""Cross-surface visual/reflow checks against the deployed web entry point."""
import os
from pathlib import Path
from secrets import token_hex
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ORIGIN = "http://127.0.0.1:4173"
OUT = Path("artifacts")
OUT.mkdir(exist_ok=True)


def reflows(page, stage):
    report = page.evaluate("""() => ({
        viewport: innerWidth,
        content: document.documentElement.scrollWidth
    })""")
    assert report["content"] <= report["viewport"] + 1, (stage, report)


def capture(page, label):
    reflows(page, label)
    page.screenshot(path=str(OUT / ("redesign-" + label + ".png")),
                    full_page=True, animations="disabled")


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROME_BIN"),
                                args=["--no-sandbox"])
    # WebView contract simulation at the local test origin, not a device test.
    shell = browser.new_page(viewport={"width": 360, "height": 760},
                             locale="en-US", user_agent="AgentPlatformAndroid/2",
                             reduced_motion="reduce", service_workers="block")
    shell.on("pageerror", lambda error: errors.append(str(error)))
    def next_version(route):
        response = route.fetch()
        headers = dict(response.headers)
        assert route.request.headers.get("x-lord-view") == headers["x-lord-assets"]
        headers["x-lord-assets"] = "cafefeed" * 2
        route.fulfill(response=response, headers=headers)
    shell.route(ORIGIN + "/api/state", next_version)
    shell.goto(ORIGIN)
    expect(shell.locator(".interface-update")).to_be_visible()
    assert shell.locator("#landing .sky-art").evaluate("""el => {
        const pixels=el.getContext("2d").getImageData(0,0,el.width,el.height);
        return pixels.data.some(x=>x!==0) && getComputedStyle(el).display!=="none";
    }""")
    reflows(shell, "android-update")
    shell.once("dialog", lambda dialog: dialog.dismiss())
    shell.locator(".interface-update button").first.click()
    expect(shell.locator(".interface-update")).to_be_visible()
    shell.locator(".interface-update button").last.click()
    expect(shell.locator(".interface-update")).to_have_count(0)
    shell.close()
    page = browser.new_page(viewport={"width": 320, "height": 760},
                            locale="ar-EG", reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(ORIGIN)
    expect(page.locator("#guestTitle")).to_be_visible()
    assert urlsplit(page.locator(".brand-icon").get_attribute("src")).path == "/icon-192.png"
    assert page.request.get(ORIGIN + "/workspace.css").ok
    expect(page.locator("#quickFind")).to_be_hidden()
    assert page.locator(".paper-model").evaluate("el=>el.complete && el.naturalWidth>0")
    capture(page, "guest-mobile-ar")
    page.locator("#lang").click()
    expect(page.locator("html")).to_have_attribute("dir", "ltr")
    capture(page, "guest-mobile-en")
    page.locator("#lang").click()
    page.locator(".guest-footer a").click()
    expect(page.locator("#social")).to_be_visible()
    expect(page.locator("#postForm")).to_be_hidden()
    capture(page, "social-guest-mobile-ar")
    page.locator(".brand").click()
    expect(page.locator("#landing")).to_be_visible()
    page.locator('[data-example="compare"]').click()
    page.locator("#useExample").click()
    expect(page.locator("#handle")).to_be_focused()
    page.locator("#handle").fill("ux_" + token_hex(4))
    page.locator("#password").fill("redesign-fixture-not-a-real-password")
    page.locator("#authGo").click()
    expect(page.locator("#desk")).to_be_visible()
    expect(page.locator("header .guest-signup")).to_be_hidden()
    expect(page.locator("#left")).to_have_value("البحث\nالتصميم")
    capture(page, "agent-mobile-ar")
    page.keyboard.press("Control+k")
    expect(page.locator("#jumpTo")).to_be_visible()
    expect(page.locator("#jumpTo input")).to_be_focused()
    expect(page.locator("#jumpTo button").filter(has_text="الإدارة")).to_have_count(0)
    page.locator("#jumpTo input").fill(page.locator("#chatMode").text_content())
    # Explicitly discard the fixture comparison when switching modes.
    page.once("dialog", lambda dialog: dialog.accept())
    page.keyboard.press("Enter")
    expect(page.locator("#jumpTo")).to_be_hidden()
    expect(page.locator("#chatMode")).to_have_attribute("aria-pressed","true")
    expect(page.locator("#prompt")).to_be_visible()
    capture(page, "chat-mobile-ar")
    page.locator("#socialNav").click()
    expect(page.locator("#post")).to_be_visible()
    msg = "اختبار تجربة المجتمع من الموبايل"
    page.locator("#post").fill(msg)
    page.locator("#publish").click()
    expect(page.locator("#feed article.post > p").filter(has_text=msg).first).to_be_visible()
    capture(page, "social-mobile-ar")
    page.locator("#lang").click()
    expect(page.locator("html")).to_have_attribute("dir", "ltr")
    capture(page, "social-mobile-en")
    page.set_viewport_size({"width": 1440, "height": 900})
    capture(page, "social-desktop-en")
    page.locator("#theme").click()
    capture(page, "social-desktop-en-theme")
    # A returning member at the site root should prepare immediately. A
    # subsequent privileged lookup retires that readiness indication.
    prepares = []
    def ready_state(route):
        response = route.fetch()
        route.fulfill(response=response, json={**response.json(), "privateBrowserLive": True, "agentReady": True})
    def stub_tools(route):
        response = route.fetch()
        route.fulfill(response=response, json={**response.json(), "engine": {
            "work": True, "access": {"research": True, "webSearch": True, "team": True}}})
    def prepare(route):
        prepares.append(route.request.post_data_json)
        route.fulfill(json={"ready": True})
    page.route("**/api/state", ready_state)
    page.route("**/api/studio", stub_tools)
    page.route("**/api/prepare-workspace", prepare)
    page.route("**/api/work-tools", lambda r: r.fulfill(json={
        "url": "https://www.iana.org/", "title": "IANA", "text": "Fixture ready"}))
    page.goto(ORIGIN + "/")
    page.reload()
    expect(page.locator("#prepareStatus")).to_be_visible()
    expect(page.locator("#prepareStatus")).to_have_text("Workspace ready")
    assert prepares and prepares[-1]["mode"] == "agent"
    page.locator("#openStudio").click()
    page.get_by_role("button", name="Research & team").click()
    page.get_by_text("Web search · Read a page · Search X", exact=True).click()
    page.get_by_label("Search tool", exact=True).select_option("fetch")
    page.get_by_label("Public page URL").fill("https://www.iana.org/")
    page.get_by_role("button", name="Fetch page").click()
    expect(page.get_by_text("Fixture ready", exact=True)).to_be_visible()
    expect(page.locator("#prepareStatus")).to_be_hidden()
    before = len(prepares)
    page.get_by_label("Team brief", exact=True).fill("Private text")
    expect(page.locator("#prepareStatus")).to_have_text("Workspace ready")
    assert len(prepares) == before + 1 and "Private text" not in str(prepares)
    assert not errors, errors
    browser.close()
