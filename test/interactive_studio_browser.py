"""Exercise real Studio drafts, opaque previews, standalone HTML and exports in Chromium."""
import os
import re
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


class ModelFixture(BaseHTTPRequestHandler):
    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["content-length"])))
        if "taskId" in data:
            assert "Return only JSON for Lord Studio" in data["prompt"] and data.get("format", "txt") == "txt"
            assert data.get("context") is None
            result = json.dumps({"app": "tasks", "theme": "night", "language": "en", "title": "Release list",
                                 "columns": ["Deliverable"], "rows": [["Check the report", False]]})
            body = json.dumps({"taskId": data["taskId"], "workspaceId": data["workspaceId"], "result": result}).encode()
            mime = "application/json"
        else:
            assert data["stream"]
            item = {"choices": [{"delta": {"content": "# Draft\nRecorded sales"}, "finish_reason": "stop"}]}
            body = ("data: " + json.dumps(item) + "\n\ndata: [DONE]\n\n").encode()
            mime = "text/event-stream"
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def exercise(browser, origin, temp):
    page = browser.new_page(viewport={"width": 375, "height": 812}, locale="en-US", accept_downloads=True)
    page.set_default_timeout(7000)
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: requests.append(req.url))
    page.goto(origin + "/#signup")
    page.locator("#handle").fill("studio_member")
    page.locator("#password").fill("synthetic-password")
    page.locator("#authGo").click()
    expect(page.locator("#desk")).to_be_visible()
    if page.locator("html").get_attribute("lang") == "ar":
        page.locator("#lang").click()
    page.locator("#openStudio").click()
    tools = page.locator("dialog.suite-dialog")

    def pick(name):
        tools.get_by_role("button", name=name, exact=True).click()

    pick("Lord Studio")
    tools.locator(".app-builder summary").click()
    tools.get_by_label("App brief", exact=True).fill("اعملي لوحة لحساب الأرباح والمصاريف بالجنيه")
    pick("Build & preview")
    editor = tools.locator(".artifact-editor")
    frame = page.frame_locator(".artifact-preview .studio-app")
    expect(frame.locator("h1")).to_have_text("الأرباح والمصاريف")
    assert tools.evaluate("el=>el.scrollWidth<=el.clientWidth")
    assert frame.locator("html").evaluate("el=>el.scrollWidth<=el.clientWidth")
    assert frame.locator("html").evaluate("""el=>{
        try{parent.document.body;return false}catch{}
        try{localStorage.length;return false}catch{}
        return window.origin==='null';
    }""")
    dangerous = '</script><img src="https://invalid.example/call">'
    for kind, label, amount in [("in", dangerous, "٣٠٫٢٥"), ("out", "ورق", "10.05")]:
        frame.get_by_label("البيان", exact=True).fill(label)
        frame.get_by_label("المبلغ", exact=True).fill(amount)
        frame.get_by_label("النوع", exact=True).select_option(kind)
        frame.get_by_role("button", name="إضافة", exact=True).click()
    expect(frame.locator("article")).to_have_count(2)
    expect(frame.locator(".total")).to_contain_text("٢٠٫٢٠")
    expect(frame.locator("img")).to_have_count(0)
    pick("Save")
    expect(editor.get_by_text("Version history · v1")).to_be_visible()
    editor.get_by_label("App colors").select_option("night")
    expect(frame.locator("body")).to_have_class("night")
    expect(frame.locator("article")).to_have_count(2)
    editor.get_by_label("App heading").fill("الشركة")
    expect(frame.locator("h1")).to_have_text("الشركة")
    pick("Save")
    pick("Version history · v2")
    tools.get_by_label("Earlier revision", exact=True).select_option("1")
    pick("Restore as new revision")
    expect(editor.get_by_text("Version history · v3")).to_be_visible()
    expect(frame.locator("body")).to_have_class("mint")
    pick("New file")
    pick("الأرباح والمصاريف")
    expect(frame.locator(".total")).to_contain_text("٢٠٫٢٠")
    with page.expect_download() as download:
        pick("Download app code")
    path = Path(temp, "studio.html")
    download.value.save_as(path)
    offline = browser.new_page()
    offline.goto(path.as_uri())
    expect(offline.locator(".total")).to_contain_text("٢٠٫٢٠")
    expect(offline.locator("img")).to_have_count(0)
    offline.locator("article button").last.click()
    expect(offline.locator(".total")).to_contain_text("٣٠٫٢٥")
    offline.close()
    with page.expect_download() as saved:
        pick("Save & download")
    assert saved.value.suggested_filename == "Lord-AI.html"
    assert b"function runApp(" in Path(saved.value.path()).read_bytes()
    assert "/api/lord/file?" in saved.value.url and "revision=3" in saved.value.url, saved.value.url
    pick("Transform")
    dialog = page.locator(".transform-dialog")
    expect(dialog).to_be_visible()
    assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth")
    assert "-10.05" in dialog.locator("textarea").input_value()
    for ext, member in [("xlsx", "xl/worksheets/sheet1.xml"), ("docx", "word/document.xml"), ("pptx", "ppt/slides/slide1.xml")]:
        with page.expect_download() as download:
            dialog.locator('[data-format="'+ext+'"]').click()
        with ZipFile(download.value.path()) as package:
            content = package.read(member)
            assert b"10.05" in content and b"<img" not in content
            if ext == "xlsx":
                assert b"<v>-10.05</v>" in content and b"<v>30.25</v>" in content
    dialog.locator("textarea").fill("البند,القيمة,الوحدة\nبيع,800,جنيه\nصافي الربح,240,جنيه")
    columns = dialog.get_by_role("checkbox", name="Split CSV in Excel into 3 columns and 3 rows including headers")
    expect(columns).to_be_checked()
    for table in [True,False]:
        columns.set_checked(table)
        with page.expect_download() as download:
            dialog.locator('[data-format="xlsx"]').click()
        with ZipFile(download.value.path()) as package:
            content = package.read("xl/worksheets/sheet1.xml")
            assert (b"<v>240</v>" in content) is table
    dialog.locator("textarea").fill(
        "| Revenue | Metrics |\n| --- | --- |\n| **240** | CTR **2.00%** · CPC **0.75** |"
    )
    with page.expect_download() as download:
        dialog.locator('[data-format="xlsx"]').click()
    with ZipFile(download.value.path()) as package:
        sheet = package.read("xl/worksheets/sheet1.xml").decode("utf-8")
        assert "<v>240</v>" in sheet
        assert ">CTR 2.00% · CPC 0.75</t>" in sheet and "**" not in sheet
    dialog.locator("textarea").fill(
        "Monthly summary.\n\n| Revenue | Metrics |\n| --- | --- |\n"
        "| **240** | CTR 2.00% |\n\nEnd of report."
    )
    with page.expect_download() as download:
        dialog.locator('[data-format="docx"]').click()
    with ZipFile(download.value.path()) as package:
        document = ElementTree.fromstring(package.read("word/document.xml"))
        w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        body = document.find(w + "body")
        table, = body.iter(w + "tbl")
        header, values = table.findall(w + "tr")
        assert ["".join(cell.itertext()) for cell in header.findall(w + "tc")] == ["Revenue", "Metrics"]
        assert ["".join(cell.itertext()) for cell in values.findall(w + "tc")] == ["240", "CTR 2.00%"]
        index = list(body).index(table)
        assert any(p.tag == w + "p" and "Monthly summary." in "".join(p.itertext()) for p in body[:index])
        assert any(p.tag == w + "p" and "End of report." in "".join(p.itertext()) for p in body[index + 1:])
    dialog.locator("textarea").fill("العائد ٣٠ جنيه\nمصروفات ١٠ جنيه\nصافي الربح ٢٠ جنيه")
    for ext, signature in [("html", b"<!doctype html>"), ("pdf", b"%PDF-1.4"), ("png", b"\x89PNG")]:
        with page.expect_download() as download:
            dialog.locator('[data-format="'+ext+'"]').click()
        assert Path(download.value.path()).read_bytes().startswith(signature)
    dialog.locator("textarea").fill("\n".join(f"بند المصروفات رقم {i}" for i in range(1, 15)))
    with page.expect_download() as download:
        dialog.locator('[data-format="png"]').click()
    graphic = Path(download.value.path()).read_bytes()
    assert graphic.startswith(b"\x89PNG") and int.from_bytes(graphic[16:20], "big") == 1080
    assert 1350 < int.from_bytes(graphic[20:24], "big") <= 5400
    dialog.locator("textarea").fill("The report is ready.")
    if dialog.locator('[data-format="wav"]').is_visible():
        with page.expect_download() as recording:
            dialog.locator('[data-format="wav"]').click()
        assert Path(recording.value.path()).read_bytes().startswith(b"RIFF")
    dialog.get_by_role("button", name="Close").click()
    expect(editor.get_by_text("Version history · v3")).to_be_visible()
    # Multiple pages share the same revision, and each owns its own row data.
    tools.get_by_label("App brief", exact=True).fill("Build a multi-page app named Shop, with sales in USD, tasks and a percentage calculator")
    pick("Build & preview")
    expect(frame.locator("h1")).to_have_text("Shop")
    expect(frame.locator("nav button")).to_have_count(3)
    assert tools.evaluate("el=>el.scrollWidth<=el.clientWidth")
    assert frame.locator("html").evaluate("el=>el.scrollWidth<=el.clientWidth")
    expense = frame.locator("#page-0")
    expense.get_by_label("Description").fill("Paper")
    expense.get_by_label("Amount").fill("3.80")
    expense.get_by_label("Type").select_option("out")
    expense.get_by_role("button", name="Add", exact=True).click()
    expense.get_by_role("button", name="Edit Paper").click()
    expense.get_by_label("Amount").fill("4.50")
    expense.get_by_role("button", name="Save edit", exact=True).click()
    expect(expense.locator("article")).to_have_count(1)
    expect(expense.locator(".loss")).to_contain_text("4.50")
    frame.locator("nav button").nth(1).click()
    tasks = frame.locator("#page-1")
    tasks.get_by_label("Task", exact=True).fill("Restock")
    tasks.get_by_role("button", name="Add", exact=True).click()
    tasks.get_by_role("checkbox").check()
    tasks.get_by_role("button", name="Edit Restock").click()
    tasks.get_by_label("Task", exact=True).fill("Restock paper")
    tasks.get_by_role("button", name="Save edit", exact=True).click()
    expect(tasks.get_by_role("checkbox")).to_be_checked()
    frame.locator("nav button").last.click()
    frame.get_by_label("First number").fill("1")
    frame.get_by_label("Second number").fill("8")
    frame.locator("nav button").first.click()
    expect(expense.locator(".loss")).to_contain_text("4.50")
    frame.locator("nav button").last.click()
    expect(frame.locator("#page-2 .total bdi")).to_have_text("12.50 %")
    frame.locator("summary").click()
    expect(frame.locator(".overview")).to_contain_text("Tasks complete 1 of 1")
    expect(frame.locator(".overview")).to_contain_text("-4.50 USD")
    editor.get_by_label("Current page").select_option("1")
    expect(tasks.get_by_role("checkbox")).to_be_checked()
    editor.get_by_label("Page name").fill("Deliveries")
    expect(frame.locator('nav [aria-current]')).to_have_text("Deliveries")
    pick("Move earlier")
    expect(frame.locator("#page-0 article")).to_contain_text("Restock paper")
    editor.get_by_label("New page type").select_option("inventory")
    pick("Add page")
    expect(frame.locator('nav [aria-current]')).to_have_text("Inventory")
    inventory = frame.locator("#page-3")
    for label, value in [("Item", dangerous), ("Quantity", "15"), ("Price", "3.20")]:
        inventory.get_by_label(label).fill(value)
    inventory.get_by_role("button", name="Add", exact=True).click()
    expect(inventory.locator("article")).to_contain_text(dangerous)
    expect(frame.locator("img")).to_have_count(0)
    pick("Save")
    expect(editor.get_by_text("Version history · v1")).to_be_visible()
    page.once("dialog", lambda confirm: confirm.accept())
    pick("Remove page")
    expect(frame.locator("nav button")).to_have_count(3)
    pick("Save")
    pick("Version history · v2")
    tools.get_by_label("Earlier revision", exact=True).select_option("1")
    pick("Restore as new revision")
    expect(editor.get_by_text("Version history · v3")).to_be_visible()
    pick("New file")
    pick("Shop")
    expect(frame.locator("nav button")).to_have_count(4)
    expect(frame.locator("#page-0 input[type=checkbox]")).to_be_checked()
    frame.locator("nav button").nth(1).click()
    expect(frame.locator("#page-1 .loss")).to_contain_text("4.50")
    frame.locator("nav button").last.click()
    expect(inventory.locator("article")).to_contain_text(dangerous)
    for i, name in enumerate(["Download app code", "Save & download"]):
        with page.expect_download() as download:
            pick(name)
        path = Path(temp, f"shop-{i}.html")
        download.value.save_as(path)
        offline = browser.new_page(viewport={"width": 320, "height": 550})
        offline.goto(path.as_uri())
        expect(offline.locator("#page-0 input[type=checkbox]")).to_be_checked()
        offline.locator("nav button").nth(1).click()
        expect(offline.locator("#page-1 .loss")).to_contain_text("4.50")
        offline.locator("nav button").last.click()
        expect(offline.locator("#page-3 article")).to_contain_text(dangerous)
        expect(offline.locator("img")).to_have_count(0)
        assert offline.locator("html").evaluate("el=>el.scrollWidth<=el.clientWidth")
        offline.close()
    pick("Transform")
    assert "Restock paper" in dialog.locator("textarea").input_value()
    with page.expect_download() as download:
        dialog.locator('[data-format="xlsx"]').click()
    with ZipFile(download.value.path()) as package:
        content = package.read("xl/worksheets/sheet1.xml")
        assert b"Restock paper" in content and b"Inventory" in content and b"<v>-4.50</v>" in content
    dialog.get_by_role("button", name="Close").click()
    example = browser.new_page(viewport={"width": 320, "height": 600})
    example.goto(origin + "/api/examples/shop")
    expect(example.locator("html")).to_have_attribute("dir", "rtl")
    expect(example.locator("nav button")).to_have_count(4)
    example.locator("nav button").last.click()
    example.get_by_label("صافي الربح").fill("٢٤٠")
    example.get_by_label("الإيرادات").fill("٨٠٠")
    expect(example.locator("#page-3 .total bdi")).to_have_text("٣٠٫٠٠ %")
    # Downloads originate from a link outside the sandboxed example.
    file = example.request.get(origin + "/api/examples/shop.html")
    assert file.status == 200
    assert file.headers["content-disposition"] == 'attachment; filename="Lord-Studio-Shop.html"'
    path = Path(temp, "Lord-Studio-Shop.html")
    path.write_bytes(file.body())
    example.goto(path.as_uri())
    expect(example.locator("nav button")).to_have_count(4)
    example.locator("nav button").nth(1).click()
    expect(example.locator("#page-1 article")).to_have_count(2)
    example.close()
    # Research payload is the *current selection*, including reference URLs.
    def research_capabilities(route):
        if route.request.method != "GET":
            return route.continue_()
        response = route.fetch()
        data = response.json()
        data["engine"]["work"] = True
        data["engine"]["access"].update({"webSearch": True, "research": True})
        route.fulfill(response=response, json=data)

    page.route("**/api/studio", research_capabilities)
    page.route("**/api/work-tools", lambda route: route.fulfill(json={"ticket": "fixture", "revision": 0,
        "via": ["native", "crossref"], "checked": "2026-12-18", "items": [
            {"title": "Study 1", "text": "First excerpt", "date": "2025", "url": "https://first.example/"},
            {"title": "Study 2", "text": "Second excerpt", "date": "2026", "url": "https://second.example/"}]}))
    pick("Research & team")
    tools.get_by_label("Research question", exact=True).fill("Energy")
    pick("Find sources")
    tools.get_by_label("Study 1", exact=True).uncheck()
    pick("Transform")
    copy = dialog.locator("textarea").input_value()
    assert "First excerpt" not in copy and "Second excerpt" in copy and "https://second.example/" in copy
    with page.expect_download() as report:
        dialog.locator('[data-format="docx"]').click()
    with ZipFile(report.value.path()) as package:
        document = package.read("word/document.xml")
        assert b"second.example" in document and b"first.example" not in document
    dialog.get_by_role("button", name="Close").click()
    pick("Lord Studio")
    tools.get_by_text("Create from a brief", exact=True).click()
    tools.get_by_label("Output file", exact=True).select_option("app")
    tools.get_by_label("File brief", exact=True).fill("Build a task tracker")
    pick("Generate draft with Agent")
    runs = page.locator("dialog.agent-runs")
    expect(runs.locator(".run-app h4")).to_have_text("Release list", timeout=15000)
    expect(runs.locator(".run-app pre")).to_be_hidden()
    expect(runs.locator(".run-prompt").last).not_to_contain_text("Return only JSON")
    runs.get_by_text("Original app definition", exact=True).click()
    expect(runs.locator(".run-app pre")).to_contain_text("Check the report")
    runs.get_by_text("Original app definition", exact=True).click()
    runs.get_by_role("button", name="Transform", exact=True).click(timeout=15000)
    assert "Check the report" in dialog.locator("textarea").input_value()
    with page.expect_download() as agent:
        dialog.locator('[data-format="xlsx"]').click()
    with ZipFile(agent.value.path()) as package:
        assert b"Check the report" in package.read("xl/worksheets/sheet1.xml")
    dialog.get_by_role("button", name="Close").click()
    vote = runs.locator(".run-output .result-rating").last
    vote.locator("summary").click()
    with page.expect_response(lambda response: response.url == origin + '/api/feedback') as voted:
        vote.get_by_role("button", name="Rate 5 of 5").click()
    assert voted.value.json() == {"score": 5}
    expect(vote.locator("summary")).to_have_text("Your rating 5 / 5")
    runs.get_by_role("button", name="Open app", exact=True).click()
    expect(frame.locator("h1")).to_have_text("Release list")
    frame.locator('input[type="checkbox"]').check()
    expect(frame.locator("s")).to_have_text("Check the report")
    pick("Close")
    page.locator("#chatMode").click()
    page.locator("#prompt").fill("Build a profit dashboard")
    page.locator("#submit").click()
    reply = page.locator("#messages")
    reply.get_by_role("button", name="Transform", exact=True).click(timeout=12000)
    assert "Recorded sales" in dialog.locator("textarea").input_value()
    dialog.get_by_role("button", name="Close").click()
    vote = reply.locator(".result-rating").last
    vote.locator("summary").click()
    vote.get_by_role("button", name="Rate 4 of 5").click()
    expect(vote.locator("summary")).to_have_text("Your rating 4 / 5")
    vote.get_by_role("button", name="Remove", exact=True).click()
    expect(vote.locator("summary")).to_have_text("Rate result")
    reply.get_by_role("button", name="Build app", exact=True).click()
    expect(frame.locator("h1")).to_have_text("Profits & expenses")
    pick("Close")
    page.locator("#agentMode").click()
    page.locator("#launchApps").click()
    apps = page.locator("dialog.lord-apps")
    apps.locator('[data-app="Business"]').click()
    for i, amount in enumerate(["500", "300", "50"]):
        apps.locator('input[type="number"]').nth(i).fill(amount)
    apps.get_by_role("button", name="Calculate locally", exact=True).click()
    apps.get_by_role("button", name="Transform", exact=True).click()
    assert "30.00%" in dialog.locator("textarea").input_value()
    dialog.get_by_role("button", name="Close").click()
    apps.locator(".apps-bar button").first.click()
    apps.locator('[data-app="Developer"]').click()
    apps.locator("textarea").fill("Build a percentage calculator")
    apps.get_by_role("button", name="Build interactive app from brief").click()
    expect(frame.locator("h1")).to_have_text("Calculator")
    frame.get_by_label("First number").fill("6")
    frame.get_by_label("Second number").fill("0")
    expect(frame.locator(".stats")).to_contain_text("—")
    frame.get_by_label("Second number").fill("8")
    expect(frame.locator(".total")).to_contain_text("75.00 %")
    assert not any("invalid.example" in url for url in requests)
    assert not errors, errors
    print("OK — Studio mobile apps, multi-page shop, isolation, data, revision restore, offline HTML, conversions, research, chat and agent workflows")


def app_projects(browser, origin, temp):
    page = browser.new_page(viewport={"width": 375, "height": 812}, locale="en-US", accept_downloads=True)
    page.set_default_timeout(12000)
    errors, calls = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: calls.append(req.post_data_json) if req.url == origin + '/api/work' else None)
    page.goto(origin + "/#signup")
    page.locator("#handle").fill("projects_user")
    page.locator("#password").fill("synthetic-password")
    page.locator("#authGo").click()
    expect(page.locator("#desk")).to_be_visible()
    if page.locator("html").get_attribute("lang") == "ar":
        page.locator("#lang").click()
    page.locator("#agentMode").click()
    prompt = page.locator("#prompt")
    target = page.locator("#appChoiceSelect")
    prompt.fill("How can I build an iOS app?")
    expect(target).to_be_hidden()
    prompt.fill("عايز تطبيق آيفون لمصاريف المحل والمهام")
    expect(target).to_be_visible()
    expect(target).to_have_value("auto")
    expect(target.locator("option:checked")).to_contain_text("iPhone")
    assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
    page.locator("#localApp").click()
    editor = page.locator(".artifact-editor")
    frame = page.frame_locator(".artifact-preview .studio-app")
    platform = editor.get_by_label("Export platform")
    expect(platform).to_have_value("ios")
    # The inner frame can mount while the outer Studio sheet is still opening.
    # Wait for the actual sheet, then verify input, rendered row and draft separately.
    sheet = page.locator("dialog[open]").filter(has=editor)
    expect(sheet).to_be_visible()
    sheet.evaluate("(el) => Promise.all(el.getAnimations().map(a => a.finished))")
    expect(frame.locator("nav button")).to_have_count(2)
    title = frame.get_by_label("البيان", exact=True)
    amount = frame.get_by_label("المبلغ", exact=True)
    title.fill("PRIVATE ROW")
    amount.fill("20")
    expect(title).to_have_value("PRIVATE ROW")
    expect(amount).to_have_value("20")
    submit = frame.get_by_role("button", name="إضافة", exact=True)
    # Both the parent sheet and the isolated Arabic app can scroll at 375px.
    # Bring the real pointer target into view in both scrolling containers.
    page.locator(".artifact-preview .studio-app").evaluate("el => el.scrollIntoView({block:'center',behavior:'instant'})")
    submit.evaluate("el => el.scrollIntoView({block:'center',behavior:'instant'})")
    expect(submit).to_be_in_viewport(ratio=0.95)
    submit.click()
    expect(frame.locator("article")).to_contain_text("PRIVATE ROW")
    expect(editor.locator("textarea").first).to_have_value(re.compile("PRIVATE ROW"))
    for instruction in ["ضيف صفحة عملاء", "خليه داكن"]:
        editor.get_by_label("Quick change").fill(instruction)
        editor.get_by_role("button", name="Apply change").click()
        expect(editor.locator(".studio-quick-edit small")).to_have_text("Draft updated.")
    expect(frame.locator("body")).to_have_class("night")
    expect(frame.locator("nav button")).to_have_count(3)
    expect(editor.get_by_label("Current page")).to_have_value("2")
    expect(frame.locator("#page-2")).to_be_visible()
    editor.get_by_label("Current page").select_option("0")
    expect(frame.locator("article")).to_contain_text("PRIVATE ROW")
    platform.select_option("all")
    with page.expect_download() as file:
        editor.get_by_role("button", name="Save & download project").click()
    assert not calls
    assert file.value.suggested_filename == 'Lord-AI-all.zip'
    with ZipFile(file.value.path()) as bundle:
        for name in ["ios/Design.json", "android/app/src/main/assets/index.html", "web/index.html", "desktop/index.html"]:
            data = bundle.read(name)
            assert b'PRIVATE ROW' not in data
        assert len(json.loads(bundle.read('ios/Design.json'))['pages']) == 3
        index = Path(temp, "project.html")
        index.write_bytes(bundle.read("web/index.html"))
    offline = browser.new_page()
    offline.goto(index.as_uri())
    expect(offline.locator("nav button")).to_have_count(3)
    offline.get_by_label("البيان", exact=True).fill("Local")
    offline.get_by_label("المبلغ", exact=True).fill("71")
    offline.get_by_role("button", name="إضافة", exact=True).click()
    expect(offline.locator("article")).to_have_count(1)
    offline.reload()
    expect(offline.locator("article")).to_contain_text("Local")
    offline.close()
    request = page.context.request
    assert request.get(file.value.url.replace("project=all", "project=ios")).status == 400
    native = request.get(file.value.url.split("&project=")[0], headers={"User-Agent": "AgentPlatformAndroid/2"})
    assert native.headers["content-disposition"] == 'attachment; filename="Lord-AI.zip"'
    assert native.body()[:2] == b"PK"
    editor.get_by_role("button", name="Save & open app").click()
    page.wait_for_url("**/api/lord/apps/*/")
    address = page.url
    main = page.frame_locator("main iframe")
    expect(main.locator("article")).to_contain_text("PRIVATE ROW")
    manifest = request.get(address + "app.webmanifest")
    assert manifest.json()["start_url"] == address[len(origin):]
    assert "no-store" in manifest.headers["cache-control"]
    assert "PRIVATE ROW" not in manifest.text()
    main.get_by_label("البيان", exact=True).fill("Extra")
    main.get_by_label("المبلغ", exact=True).fill("80")
    main.get_by_role("button", name="إضافة", exact=True).click()
    page.get_by_role("button", name="حفظ").click()
    expect(page.locator("#message")).to_have_text("تم الحفظ في لورد")
    page.reload()
    expect(main.locator("article")).to_have_count(2)
    assert request.get(file.value.url).status == 409
    other = browser.new_page()
    other.goto(origin + "/#signup")
    other.locator("#handle").fill("other_member")
    other.locator("#password").fill("synthetic-password")
    other.locator("#authGo").click()
    expect(other.locator("#desk")).to_be_visible()
    for link in [address, address + "app.webmanifest", file.value.url]:
        assert other.context.request.get(link).status == 404
    other.close()
    page.goto(origin + '/')
    page.locator('#agentMode').click()
    prompt.fill('Build a task app for Android')
    target.select_option('regular')
    expect(page.locator('#localApp')).to_be_hidden()
    with page.expect_response(lambda response: response.url == origin + '/api/work') as draft:
        page.locator('#saveTask').click()
    assert draft.value.ok and calls[-1]['title'] == 'Build a task app for Android' and not calls[-1]['run']
    expect(prompt).to_have_value('')
    prompt.fill('Build a task app for Android')
    target.select_option('desktop')
    with page.expect_response(lambda response: response.url == origin + '/api/work') as draft:
        page.locator('#saveTask').click()
    assert draft.value.ok and 'target=desktop.' in calls[-1]['title'] and not calls[-1]['run']
    expect(prompt).to_have_value('')
    calls.clear()
    prompt.fill('Build a task app for Android')
    target.select_option('ios')
    page.locator('#submit').click()
    runs = page.locator('dialog.agent-runs')
    expect(runs.locator('.run-app h4')).to_have_text('Release list', timeout=20000)
    assert len(calls) == 1 and calls[0]['format'] == 'txt'
    assert 'target=ios.' in calls[0]['title'] and 'PRIVATE ROW' not in calls[0]['title']
    runs.get_by_role("button", name="Open app", exact=True).click()
    expect(platform).to_have_value("ios")
    assert not errors, errors
    page.close()
    print("OK — Agent app intents, private launch, four project exports, row privacy and offline changes")


with tempfile.TemporaryDirectory(prefix="studio-check-") as temp:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    broker = ThreadingHTTPServer(("127.0.0.1", 0), ModelFixture)
    threading.Thread(target=broker.serve_forever, daemon=True).start()
    env = {**os.environ, "PORT": str(port), "APP_ORIGIN": origin, "DB_PATH": str(Path(temp) / "test.sqlite"),
           "AGENT_WORKER_MODE": "external", "AGENT_EXTENDED_PROTOCOL": "1",
           "AGENT_BROKER_URL": f"http://127.0.0.1:{broker.server_port}/run", "AGENT_BROKER_KEY": "test",
           "CHAT_GATEWAY_URL": f"http://127.0.0.1:{broker.server_port}/chat",
           "CHAT_GATEWAY_KEY": "local-fixture", "CHAT_MODEL": "test", "CHAT_GATEWAY_STREAM": "1", "CHAT_DAILY_TURNS": "4"}
    worker = None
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
        worker = subprocess.Popen(["node", "lib/agent-worker.mjs"], env=env)
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.getenv("CHROME_BIN", "/usr/bin/chromium"), args=["--no-sandbox"])
            app_projects(browser, origin, temp)
            exercise(browser, origin, temp)
            browser.close()
    finally:
        broker.shutdown()
        if worker:
            worker.terminate()
            worker.wait(timeout=10)
        web.terminate()
        web.wait(timeout=10)
