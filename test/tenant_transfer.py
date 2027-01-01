"""Disposable Chromium transfer check, confined to loopback.

Run CHROME_BIN=/path/to/chrome python3 test/tenant_transfer.py for a local
keyboard check. The hosted viewer job runs test/tenant_novnc.py with the
same fixture and passes key presses through the app's private noVNC keyboard.
Playwright focuses each control and supplies the downloaded file after the
chooser opens. This checks a synthetic session and exact multipart bytes.
It cannot certify sign-in with a real identity provider, manual operation of
an OS file dialog, transfer from a phone, or a production site's upload.
"""
import http.server
import os
import secrets
import tempfile
import threading
from email import policy
from email.parser import BytesParser
from pathlib import Path
from urllib.parse import parse_qs

from playwright.sync_api import expect, sync_playwright


def check_transfer(remote, tmp, press, focus_window, reconnect=None):
    """Use noVNC keys in hosted CI and a local keyboard in the standalone check."""
    pin, session = secrets.token_hex(4), secrets.token_hex(20)
    payload = secrets.token_bytes(317)
    uploaded = threading.Event()
    uploads = []
    downloaded = threading.Event()

    class Fixture(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def send(self, body, *, login=False, download=False):
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream" if download else "text/html")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Content-Security-Policy",
                             "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
            if login:
                self.send_header("Set-Cookie", "test=" + session + "; HttpOnly; SameSite=Strict; Path=/")
            if download:
                self.send_header("Content-Disposition", 'attachment; filename="fixture.bin"')
            self.end_headers()
            self.wfile.write(body if download else body.encode())

        def do_GET(self):
            if self.path == "/":
                return self.send('<form action="/login" method="post">'
                                 '<input type="password" name="pin" autocomplete="off" autofocus>'
                                 '<button>Login</button></form>')
            if self.path == "/download":
                if self.headers.get("Cookie") != "test=" + session:
                    return self.send_error(403)
                downloaded.set()
                return self.send(payload, download=True)
            self.send_error(404)

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length < 4096:
                return self.send_error(400)
            body = self.rfile.read(length)
            if self.path == "/login" and parse_qs(body.decode()) == {"pin": [pin]}:
                return self.send('<a href="/download" download>Download</a>'
                                 '<form action="/file" method="post" enctype="multipart/form-data">'
                                 '<input type="file" name="upload"><button>Upload</button></form>', login=True)
            if self.path == "/file" and self.headers.get("Cookie") == "test=" + session and downloaded.is_set():
                envelope = ("Content-Type: " + self.headers["Content-Type"] + "\r\n\r\n").encode()
                parts = list(BytesParser(policy=policy.default).parsebytes(envelope + body).iter_parts())
                if (len(parts) == 1 and parts[0].get_param("name", header="Content-Disposition") == "upload"
                        and parts[0].get_filename() == "fixture.bin" and parts[0].get_payload(decode=True) == payload):
                    uploads.append(True)
                    uploaded.set()
                    return self.send("<p>Upload verified</p>")
            self.send_error(403)

    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as endpoint:
        threading.Thread(target=endpoint.serve_forever, daemon=True).start()
        try:
            url = f"http://127.0.0.1:{endpoint.server_port}"
            remote.set_default_timeout(8000)
            remote.route("**/*", lambda r: r.continue_() if r.request.url.startswith(url + "/") else r.abort())
            assert remote.request.get(url + "/download").status == 403
            assert not downloaded.is_set()
            remote.goto(url)
            remote.bring_to_front()
            remote.locator("input").focus()
            focus_window()
            for ch in [*pin, "Enter"]:
                press(ch)
            remote.get_by_role("link", name="Download").focus()
            with remote.expect_download() as event:
                press("Enter")
            download = event.value
            assert downloaded.is_set() and download.suggested_filename == "fixture.bin"
            sample = tmp / "fixture.bin"
            assert not sample.exists()
            download.save_as(sample)
            assert sample.read_bytes() == payload, "Partial or incorrect browser download"
            if reconnect:
                reconnect()
                focus_window()
                assert not uploads
            # A real key must open the chooser. Playwright supplies only the
            # just-downloaded fixture, never a file from the user's computer.
            remote.locator('input[type=file]').focus()
            with remote.expect_file_chooser() as opened:
                press("Enter")
            chooser = opened.value
            assert not chooser.is_multiple()
            chooser.set_files(sample)
            remote.get_by_role("button", name="Upload").focus()
            press("Enter")
            expect(remote.locator("p")).to_have_text("Upload verified")
            assert uploaded.is_set() and len(uploads) == 1
            return pin
        finally:
            endpoint.shutdown()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROME_BIN"))
        try:
            tab = browser.new_page(accept_downloads=True)
            check_transfer(tab, Path(tmp), tab.keyboard.press, lambda: None)
            print("PASS local Chromium fixture with authenticated download, chooser and multipart byte check")
        finally:
            browser.close()
