"""Exercise the task reminder UI, API and durable receipts on a disposable server."""
import os
import socket
import sqlite3
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def exercise(browser, origin, db_path):
    page = browser.new_page(viewport={"width": 360, "height": 790}, locale="en-US", service_workers="block")
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.goto(origin + "/#signup")
    page.locator("#handle").fill("member_reminders")
    page.locator("#password").fill("synthetic-password")
    page.locator("#authGo").click()
    expect(page.locator("#desk")).to_be_visible()
    now = int(time.time()*1000)
    with sqlite3.connect(db_path) as db:
        owner, = db.execute("SELECT id FROM users WHERE handle='member_reminders'").fetchone()
        db.execute("INSERT INTO work VALUES('one',?,'agent','Check delivery','',?)", (owner,now))
        db.execute("INSERT INTO agent_jobs VALUES('one',?,'paused',?,?)", (owner,now,now))
    page.goto(origin + "/#agent")
    page.locator("#runsButton").click()
    page.locator('[data-group="attention"]').click()
    editor = page.locator('dialog[aria-labelledby="reminderHeading"]')
    page.get_by_role("button",name="Remind me later").click()
    expect(editor).to_contain_text("Check delivery")
    editor.locator("input").fill("0")
    editor.get_by_role("button", name="Save reminder").click()
    expect(editor).to_be_visible()
    editor.locator("input").fill("12")
    editor.get_by_role("button", name="Save reminder").click()
    expect(page.locator(".run-status")).to_contain_text("Reminder set")
    page.locator('[data-group="unread"]').click()
    expect(page.locator(".run-title")).to_have_count(0)
    page.reload()
    page.locator("#runsButton").click()
    page.locator('[data-group="reminders"]').click()
    edit = page.get_by_role("button",name="Edit reminder")
    edit.click()
    editor.get_by_role("button", name="Cancel reminder").click()
    expect(page.locator(".run-status")).to_contain_text("Reminder cancelled")
    expect(page.locator(".run-title")).to_have_count(0)
    page.locator('[data-group="unread"]').click()
    page.get_by_role("button",name="Remind me later").click()
    with sqlite3.connect(db_path) as db:
        db.execute("UPDATE agent_jobs SET state='failed',updated=updated+1 WHERE id='one'")
    editor.locator("input").fill("23")
    editor.get_by_role("button", name="Save reminder").click()
    expect(page.locator(".run-status")).to_contain_text("task or reminder changed")
    expect(page.locator(".run-unread")).to_contain_text("Check delivery")
    with sqlite3.connect(db_path) as db:
        assert db.execute("SELECT * FROM task_notice_reminders").fetchall() == []
        assert db.execute("SELECT state FROM agent_jobs WHERE id='one'").fetchone()==("failed",)
    assert not errors, errors
    page.close()
    print("PASS reminder persistence, cancellation, invalid delay and concurrent status change")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="lord-reminders-") as folder:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1",0))
            port=sock.getsockname()[1]
        origin=f"http://127.0.0.1:{port}"
        db_path=Path(folder) / "test.sqlite"
        env={**os.environ,"HOST":"127.0.0.1","PORT":str(port),"APP_ORIGIN":origin,"DB_PATH":str(db_path),
             "CHAT_GATEWAY_URL":"","CHAT_GATEWAY_KEY":"","AGENT_BROKER_URL":"","AGENT_BROKER_KEY":""}
        web=subprocess.Popen(["node","server.mjs"],env=env)
        try:
            for _ in range(60):
                try:
                    urllib.request.urlopen(origin+"/health",timeout=1).close()
                    break
                except urllib.error.URLError:
                    time.sleep(.1)
            else:
                raise RuntimeError("Local server unavailable")
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=os.getenv("CHROME_BIN","/usr/bin/chromium"),args=["--no-sandbox"])
                exercise(browser,origin,db_path)
                browser.close()
        finally:
            web.terminate()
            web.wait(timeout=8)
