"""Verify a fresh guest launch in the debug app on the CI emulator."""
import http.client
import http.server
import json
from pathlib import Path
import re
import ssl
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET


class GuestProxy(http.server.BaseHTTPRequestHandler):
    """Serve the local guest application over HTTPS. Never forward credentials."""

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get("Host") != "localhost:8443" or not self.path.startswith("/"):
            return self.send_error(400)
        headers = {k: self.headers[k] for k in ("User-Agent", "Accept-Language", "X-Lord-View")
                   if self.headers.get(k)}
        headers["Host"] = "localhost:8443"
        upstream = http.client.HTTPConnection("127.0.0.1", 4173, timeout=10)
        try:
            upstream.request("GET", self.path, headers=headers)
            response = upstream.getresponse()
            body = response.read()
        finally:
            upstream.close()
        self.send_response(response.status)
        for key in ("Content-Type", "Cache-Control", "Content-Security-Policy", "X-Lord-Assets"):
            if response.getheader(key):
                self.send_header(key, response.getheader(key))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        if self.path.split("?")[0] in ("/", "/app.js", "/aurora.css", "/api/state"):
            print(self.path.split("?")[0], response.status, flush=True)
        if response.status == 200 and self.path == "/api/state":
            revision = response.getheader("X-Lord-Assets", "")
            if (re.fullmatch(r"[a-f0-9]{16}", revision)
                    and headers.get("X-Lord-View") == revision
                    and "AgentPlatformAndroid/1" in headers.get("User-Agent", "").split()
                    and json.loads(body)["user"] is None):
                self.server.current.set()


def visible_guest(xml):
    for view in ET.fromstring(xml).iter("node"):
        if view.get("package") != "new.ai.lordai.net" or view.get("class") != "android.webkit.WebView":
            continue
        text = " ".join(node.get("text", "") + " " + node.get("content-desc", "") for node in view.iter("node"))
        words = " ".join(text.lower().split())
        if ("put your agent" in words and "to work" in words) or ("سلّم المهمة" in words and "لوكيلك الذكي" in words):
            return True
    return False


def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=15)


def verify(folder, screenshot):
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(folder / "server.pem", folder / "server.key")
    with http.server.ThreadingHTTPServer(("127.0.0.1", 8443), GuestProxy) as server:
        server.socket = tls.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
        server.current = threading.Event()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            adb("shell", "am", "start", "-W", "-n", "new.ai.lordai.net/net.lordai.mobile.WorkspaceActivity")
            if not server.current.wait(60):
                raise RuntimeError("Missing matching guest WebView and server asset headers")
            for _ in range(12):
                # WebView accessibility nodes can appear after the first dump.
                path = "/sdcard/lord-guest.xml"
                adb("shell", "rm", "-f", path)
                try:
                    adb("shell", "uiautomator", "dump", path)
                    if visible_guest(adb("exec-out", "cat", path)):
                        break
                except (subprocess.CalledProcessError, ET.ParseError):
                    pass
                time.sleep(1)
            else:
                raise RuntimeError("Guest headline missing from the Android WebView accessibility tree")
            png = adb("exec-out", "screencap", "-p")
            if not png.startswith(b"\x89PNG\r\n\x1a\n") or len(png) < 8192:
                raise RuntimeError("Invalid Android screenshot")
            screenshot.write_bytes(png)
            print("Guest WebView displayed the landing page using the current interface.")
        finally:
            server.shutdown()


if __name__ == "__main__":
    verify(Path(sys.argv[1]), Path(sys.argv[2]))
