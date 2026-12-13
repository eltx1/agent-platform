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
    page = browser.new_page(viewport={"width": 320, "height": 760},
                            locale="ar-EG", reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(ORIGIN)
    expect(page.locator("#guestTitle")).to_be_visible()
    assert urlsplit(page.locator(".brand-icon").get_attribute("src")).path == "/icon-192.png"
    assert page.request.get(ORIGIN + "/workspace.css").ok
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
    page.locator("#chatMode").click()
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
    assert not errors, errors
    browser.close()
