"""Exercises the real member view, using local data without sending work."""
from playwright.sync_api import expect


def check_apps(page, origin):
    page.set_default_timeout(7000)
    app = page.locator("dialog.lord-apps")
    launch = page.locator("#launchApps")
    launch.click()
    expect(app.locator("[data-app]")).to_have_count(12)
    assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.screenshot(path="artifacts/apps-mobile.png", animations="disabled")
    search = app.get_by_role("searchbox")
    search.fill("ترجم")
    expect(app.locator("[data-app]")).to_have_count(1)
    search.fill("")
    for key in ["Research", "Developer", "Excel", "Writer", "Slides", "PDF", "Video", "Browser", "Translator", "Designer", "Marketing", "Business"]:
        app.locator('[data-app="' + key + '"]').click()
        expect(app.locator("h2")).to_have_text("Lord " + key)
        assert app.evaluate("e=>e.scrollWidth<=e.clientWidth+1"), key
        fields = app.locator(".apps-form input")
        buttons = app.locator(".apps-actions button")
        if key == "Excel":
            fields.first.set_input_files([{"name": n+".csv", "mimeType": "text/csv", "buffer": b} for n,b in
                                         [("one", b"code,value\nA,2"), ("two", b"value,code\n4,B")]])
            buttons.nth(1).click()
            expect(app.locator("pre")).to_contain_text('"B","4"')
        if key == "Designer":
            fields.first.fill("Lord light")
            buttons.first.click()
            expect(app.locator("canvas")).to_have_attribute("width", "1080")
            with page.expect_download() as dl:
                app.locator(".apps-preview button").click()
            assert dl.value.path().read_bytes()[:4] == b"\x89PNG"
        if key in ("Marketing", "Business"):
            values = [100, 250, 5000, 200] if key == "Marketing" else [500, 300, 50]
            for i, value in enumerate(values):
                app.locator('input[type=number]').nth(i).fill(str(value))
            buttons.nth(1).click()
            expect(app.locator("pre")).to_contain_text("2.50" if key == "Marketing" else "30.00%")
        app.locator(".apps-bar button").first.click()
    page.keyboard.press("Escape")
    page.set_default_timeout(30000)
    expect(app).not_to_be_visible()


def check_briefs(page):
    app = page.locator("dialog.lord-apps")
    for key, fmt in [("Developer", "site"), ("Writer", "txt"), ("Slides", "txt"), ("Translator", "txt"), ("Browser", "txt")]:
        page.locator("#launchApps").click()
        app.locator('[data-app="' + key + '"]').click()
        app.locator("textarea").fill("Test brief")
        if key == "Translator":
            app.locator("input[type=text]").first.fill("Arabic")
        if key == "Browser":
            app.locator("input[type=url]").fill("https://example.org/")
        app.locator(".apps-actions button").first.click()
        expect(app).not_to_be_visible(timeout=4000)
        assert "Test brief" in page.locator("#prompt").input_value()
        expect(page.locator("#agentFormat")).to_have_value(fmt)
        if key == "Slides":
            assert "slides" in page.locator("#prompt").input_value()
        page.locator("#prompt").fill("")
    page.locator("#agentFormat").select_option("auto")
