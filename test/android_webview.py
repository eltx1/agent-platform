"""Verify guest launch and member mode switching on the disposable CI emulator."""
import http.client
import http.server
import json
from pathlib import Path
import re
import secrets
import ssl
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET


class WebViewProxy(http.server.BaseHTTPRequestHandler):
    """Serve the local app over HTTPS. Never accept credentials from the client."""

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get("Host") != "localhost:8443" or not self.path.startswith("/"):
            return self.send_error(400)
        headers = {k: self.headers[k] for k in ("User-Agent", "Accept-Language", "X-Lord-View")
                   if self.headers.get(k)}
        headers["Host"] = "localhost:8443"
        if self.path == "/api/state" and self.server.member:
            headers["Cookie"] = self.server.member
        if self.path == "/export-ready" and self.server.member:
            self.send_response(204 if self.server.export.wait(100) else 408)
            self.end_headers()
            return
        if self.path == "/voice-receipt" and self.server.member:
            self.server.spoken.set()
            self.send_response(204)
            self.end_headers()
            return
        upstream = http.client.HTTPConnection("127.0.0.1", 4173, timeout=10)
        try:
            upstream.request("GET", self.path, headers=headers)
            response = upstream.getresponse()
            body = response.read()
        finally:
            upstream.close()
        if self.path.split("?")[0] == "/app.js" and self.server.member:
            body += b"""
; (async () => {
    if (!window.LordSpeech) throw Error('Native bridge missing');
    const {speechDevice} = await import('/voice.js');
    const {spokenIntent} = await import('/task-space.js');
    const dev = speechDevice();
    const heard = await dev.perform('listen','en-US');
    if (spokenIntent(heard) !== 'status') throw Error('Voice intent error');
    await dev.perform('speak','en-US','running');
    dev.stop();
    await fetch('/voice-receipt');
    if ((await fetch('/export-ready')).ok) {
        const {saveFile,mergeTables}=await import('/app-lab.js');
        const table=mergeTables(['A,B\\n1,2','B,A\\n4,3']);
        saveFile(new Blob(['\\ufeff',table.text],{type:'text/csv'}),'Lord-merged.csv');
    }
})().catch(e=>console.error('Voice probe failed',e.message));
"""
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
            user = json.loads(body)["user"]
            expected = user and user.get("handle") == "mobilefixture" if self.server.member else user is None
            revision = response.getheader("X-Lord-Assets", "")
            if (re.fullmatch(r"[a-f0-9]{16}", revision)
                    and headers.get("X-Lord-View") == revision
                    and "AgentPlatformAndroid/1" in headers.get("User-Agent", "").split()
                    and expected):
                print("Matched Android asset revision",revision,flush=True)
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


def local_member():
    # This account exists only in the CI shell's disposable SQLite database.
    conn = http.client.HTTPConnection("127.0.0.1", 4173, timeout=10)
    try:
        conn.request("POST", "/api/register",
                     json.dumps({"handle": "mobilefixture", "password": secrets.token_hex(16)}),
                     {"Host": "localhost:8443", "Origin": "https://localhost:8443",
                      "Content-Type": "application/json"})
        res = conn.getresponse()
        cookie = res.getheader("Set-Cookie", "").split(";")[0]
        if res.status != 200 or not cookie.startswith("workspace="):
            raise RuntimeError("Cannot prepare the local WebView fixture")
        return cookie
    finally:
        conn.close()


def wait_for_text(*labels):
    path = "/sdcard/lord-member.xml"
    for _ in range(12):
        try:
            adb("shell", "rm", "-f", path)
            adb("shell", "uiautomator", "dump", path)
            root = ET.fromstring(adb("exec-out", "cat", path))
            for node in root.iter("node"):
                if node.get("package") != "new.ai.lordai.net":
                    continue
                words = [node.get(k, "").strip() for k in ("text", "content-desc")]
                if any(label in words for label in labels):
                    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
                    if x2 > x1 and y2 > y1:
                        return str((x1+x2)//2), str((y1+y2)//2)
        except (subprocess.CalledProcessError, ET.ParseError):
            pass
        time.sleep(1)
    raise RuntimeError("Missing visible WebView text " + labels[0])


def verify(folder, screenshot):
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(folder / "server.pem", folder / "server.key")
    with http.server.ThreadingHTTPServer(("127.0.0.1", 8443), WebViewProxy) as server:
        server.member = None
        server.spoken = threading.Event()
        server.export = threading.Event()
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
            print("Guest WebView displayed the landing page using the current interface.", flush=True)
            adb("shell", "am", "force-stop", "new.ai.lordai.net")
            server.member = local_member()
            server.current.clear()
            adb("shell", "am", "start", "-W", "-n", "new.ai.lordai.net/net.lordai.mobile.WorkspaceActivity")
            if not server.current.wait(60):
                raise RuntimeError("Member WebView did not load the current local interface")
            wait_for_text("Agent", "الوكيل")
            adb("shell", "input", "tap", *wait_for_text("Lord Apps"))
            wait_for_text("Data & files", "بيانات وملفات")
            adb("shell", "input", "tap", *wait_for_text("Close", "إغلاق"))
            print("PASS Android WebView opened the Lord Apps catalog", flush=True)
            adb("shell", "input", "tap", *wait_for_text("Chat", "الدردشة"))
            wait_for_text("New conversation", "محادثة جديدة")
            adb("shell", "input", "tap", *wait_for_text("Agent", "الوكيل"))
            wait_for_text("Private workspace", "مساحة العمل الخاصة")
            print("Member WebView rendered Agent, opened Chat and switched back to Agent.")
            if not server.spoken.wait(50):
                raise RuntimeError("No Android voice response")
            def received(key):
                data = adb("exec-out", "run-as", "new.ai.lordai.net", "cat", "files/" + key)
                if len(data) != 4:
                    raise RuntimeError("Missing virtual audio count for " + key)
                return int.from_bytes(data, "big")
            assert received("capture") == 1600
            assert received("playback") >= 2048
            print("Verified capture and playback frames", received("capture"), received("playback"))
            print("PASS WebView voice, virtual mic frames, fixture transcript, Android spoken response and playback callback")
            server.export.set()
            # Disposable emulator only. Accept the Android picker for a fresh
            # fixture export with no access to an existing user document.
            for _ in range(15):
                try:
                    adb("shell", "uiautomator", "dump", "/sdcard/lord-export.xml")
                    tree = ET.fromstring(adb("exec-out", "cat", "/sdcard/lord-export.xml"))
                    controls = [n for n in tree.iter("node") if n.get("package", "").endswith(".documentsui")]
                    if not any("Lord-merged" in n.get("text", "") for n in controls):
                        time.sleep(1)
                        continue
                    save = next(n for n in controls if n.get("enabled") == "true" and
                                (n.get("resource-id", "").endswith(":id/button1") or n.get("text", "").lower() == "save"))
                    x1, y1, x2, y2 = map(int, re.findall(r"\d+", save.get("bounds")))
                    adb("shell", "input", "tap", str((x1+x2)//2), str((y1+y2)//2))
                    break
                except (StopIteration, subprocess.CalledProcessError, ET.ParseError):
                    time.sleep(1)
            else:
                raise RuntimeError("Local export did not open the Android file picker")
            for _ in range(16):
                exported = adb("exec-out", "cat", "/sdcard/Download/Lord-merged.csv")
                if exported == b'\xef\xbb\xbf"A","B"\r\n"1","2"\r\n"3","4"':
                    break
                time.sleep(.5)
            else:
                raise RuntimeError("Saved CSV bytes did not match local merge")
            print("PASS Android saved local Lord Excel CSV through the system picker")
        finally:
            server.shutdown()


if __name__ == "__main__":
    verify(Path(sys.argv[1]), Path(sys.argv[2]))
