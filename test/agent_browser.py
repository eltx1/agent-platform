"""Run with Python Playwright and CHROME_BIN. All accounts, services and files are local fixtures."""
import json
import os
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


class Broker(BaseHTTPRequestHandler):
 def do_POST(self):
  data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
  assert data["format"] == "csv"
  assert data["context"] == {"message": "Selected note", "attachment": {"name": "input.csv", "content": "item,qty\nTea,2"}}
  body = json.dumps({"taskId": data["taskId"], "workspaceId": data["workspaceId"], "result": "item,qty\nTea,2"}).encode()
  self.send_response(200)
  self.send_header("Content-Type", "application/json")
  self.send_header("Content-Length", str(len(body)))
  self.end_headers()
  self.wfile.write(body)


with tempfile.TemporaryDirectory(prefix="agent-ui-") as temp:
 broker = ThreadingHTTPServer(("127.0.0.1", 0), Broker)
 threading.Thread(target=broker.serve_forever, daemon=True).start()
 with socket.socket() as sock:
  sock.bind(("127.0.0.1", 0))
  port = sock.getsockname()[1]
 origin = f"http://127.0.0.1:{port}"
 env = {**os.environ, "PORT": str(port), "APP_ORIGIN": origin, "DB_PATH": str(Path(temp) / "test.sqlite"),
        "AGENT_BROKER_URL": f"http://127.0.0.1:{broker.server_port}/run", "AGENT_BROKER_KEY": "test",
        "AGENT_WORKER_MODE": "external", "AGENT_EXTENDED_PROTOCOL": "1", "CHAT_GATEWAY_KEY": ""}
 web = subprocess.Popen(["node", "server.mjs"], env=env)
 worker = None
 try:
  for _ in range(60):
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
   page = browser.new_page(viewport={"width": 390, "height": 844}, locale="ar-EG", accept_downloads=True)
   errors = []
   page.on("pageerror", lambda error: errors.append(str(error)))
   page.goto(origin + "/#signup")
   page.locator("#handle").fill("browser_agent")
   page.locator("#password").fill("synthetic-password")
   page.locator("#authGo").click()
   expect(page.locator("#desk")).to_be_visible()
   page.locator("#chatMode").click()
   page.locator("#chatAttachment summary").click()
   page.locator("#chatFile").set_input_files({"name": "input.csv", "mimeType": "text/csv", "buffer": b"item,qty\nTea,2"})
   page.locator("#prompt").fill("Selected note")
   page.locator("#submit").click()
   page.get_by_role("button", name="تحويل إلى مهمة").click()
   expect(page.locator("#agentIncludeSource")).not_to_be_checked()
   expect(page.locator("#agentIncludeFile")).not_to_be_checked()
   page.locator("#agentIncludeSource").check()
   page.locator("#agentIncludeFile").check()
   page.locator("#agentFormat").select_option("csv")
   page.locator("#prompt").fill("Export a table")
   page.locator("#submit").click()
   expect(page.locator("#prompt")).to_have_value("")
   page.locator("#runsButton").click()
   runs = page.locator("dialog.agent-runs")
   runs.get_by_role("button", name="Export a table").click()
   expect(runs.get_by_text("الملف المرجعي · input.csv")).to_be_visible()
   runs.get_by_role("button", name="تشغيل المهمة").click()
   link = runs.get_by_role("link", name="نزّل الملف (.csv)")
   link.wait_for(timeout=12000)
   with page.expect_download() as download:
    link.click()
   file = download.value
   assert file.suggested_filename == "lord-ai-result.csv"
   assert file.path().read_bytes().decode("utf-8-sig") == '"item","qty"\r\n"Tea","2"\r\n'
   assert not errors, errors
   assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
 finally:
  for proc in [worker, web]:
   if proc is not None and proc.poll() is None:
    proc.terminate()
    proc.wait(timeout=8)
  broker.shutdown()
  broker.server_close()
