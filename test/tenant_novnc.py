"""Verify real noVNC pixels through the app and both WebSocket relays on a test X server."""
import ctypes as ct
import faulthandler
import os
import secrets
import select
import socket
import subprocess
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, expect

if os.getenv("GITHUB_ACTIONS") != "true" or os.getenv("RUNNER_ENVIRONMENT") != "github-hosted":
    raise SystemExit("Use a disposable hosted runner only")

faulthandler.dump_traceback_later(110, exit=True)
host = "127.0.0.1"


def ports():
    with ExitStack() as sockets:
        result = []
        for port in (24191, 0, 0, 0, 0):
            sock = sockets.enter_context(socket.socket())
            sock.bind((host, port))
            result.append(sock.getsockname()[1])
        return result[1:]


def finish(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(4)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def test_display(stack, number):
    x = ct.CDLL("libX11.so.6")
    ptr, xid, integer = ct.c_void_p, ct.c_ulong, ct.c_int
    for name, result, args in [
        ("XOpenDisplay", ptr, [ct.c_char_p]),
        ("XDefaultRootWindow", xid, [ptr]),
        ("XDefaultGC", ptr, [ptr, integer]),
        ("XSetForeground", integer, [ptr, ptr, xid]),
        ("XFillRectangle", integer, [ptr, xid, ptr, integer, integer, ct.c_uint, ct.c_uint]),
        ("XSync", integer, [ptr, integer]),
        ("XSetInputFocus", integer, [ptr, xid, integer, xid]),
        ("XSelectInput", integer, [ptr, xid, ct.c_long]),
        ("XCheckMaskEvent", integer, [ptr, ct.c_long, ptr]),
        ("XLookupKeysym", xid, [ptr, integer]),
        ("XCloseDisplay", integer, [ptr]),
    ]:
        fn = getattr(x, name)
        fn.restype, fn.argtypes = result, args
    display = x.XOpenDisplay(f":{number}".encode())
    assert display, "Cannot open test display"
    stack.callback(x.XCloseDisplay, display)
    root, gc = x.XDefaultRootWindow(display), x.XDefaultGC(display, 0)
    x.XSelectInput(display, root, 1)
    x.XSetInputFocus(display, root, 1, 0)

    def expect_key(page, char):
        # A disposable X server, with a single predetermined synthetic letter.
        event = (ct.c_long * 24)()
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            if x.XCheckMaskEvent(display, 1, event) and x.XLookupKeysym(event, 0) == ord(char):
                return
            # Playwright dispatches the HTTPS relay's intercepted POST only
            # while its sync loop is serviced. Never retry a key or lengthen the deadline.
            page.wait_for_timeout(20)
        raise AssertionError("No matching key on the remote desktop")

    def square(left, top, size, color):
        x.XSetForeground(display, gc, color)
        x.XFillRectangle(display, root, gc, left, top, size, size)

    def paint(colors):
        # A high-color background exercises image decoding, unlike solid RFB fills.
        for i in range(80 * 60):
            square(i % 80 * 8, i // 80 * 8, 8, (i * 0x9E3779) & 0xFFFFFF)
        samples = []
        for i, color in enumerate(colors):
            cx, cy = 160 + 320 * (i % 2), 120 + 240 * (i // 2)
            square(cx - 32, cy - 32, 64, color)
            samples.append([cx, cy, *color.to_bytes(3, "big")])
        x.XSync(display, 0)
        return samples

    return paint, expect_key


def expect_pixels(page, samples):
    page.wait_for_function("""samples => {
        const canvas = document.querySelector('#privateScreen canvas');
        if (!canvas || canvas.width !== 640 || canvas.height !== 480) return false;
        const ctx = canvas.getContext('2d');
        return samples.every(([x, y, ...rgb]) => {
            const pixel = ctx.getImageData(x, y, 1, 1).data;
            return pixel[3] === 255 && rgb.every((v, i) => Math.abs(pixel[i] - v) < 35);
        });
    }""", arg=samples, timeout=12000)


def private_roundtrip(pw, page, number, tmp):
    """A real form login and multipart upload. The only origin is this runner."""
    import http.server
    import threading
    from urllib.parse import parse_qs
    from email import policy
    from email.parser import BytesParser
    pin, session = secrets.token_hex(4), secrets.token_hex(20)
    payload = secrets.token_bytes(317)
    uploaded = threading.Event()

    class Fixture(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def send(self, html, login=False):
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Cache-Control", "no-store")
            if login:
                self.send_header("Set-Cookie", "test=" + session + "; HttpOnly; SameSite=Strict; Path=/")
            self.end_headers()
            self.wfile.write(html.encode())

        def do_GET(self):
            if self.path != "/":
                return self.send_error(404)
            self.send('<form action="/login" method="post"><input type="password" name="pin" autofocus><button>Login</button></form>')

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length < 4096:
                return self.send_error(400)
            body = self.rfile.read(length)
            if self.path == "/login" and parse_qs(body.decode()) == {"pin": [pin]}:
                return self.send('<form action="/file" method="post" enctype="multipart/form-data">'
                                 '<input type="file" name="upload"><button>Upload</button></form>', True)
            if self.path == "/file" and self.headers.get("Cookie") == "test=" + session:
                envelope = ("Content-Type: " + self.headers["Content-Type"] + "\r\n\r\n").encode()
                parts = list(BytesParser(policy=policy.default).parsebytes(envelope + body).iter_parts())
                if len(parts) == 1 and parts[0].get_filename() == "fixture.bin" and parts[0].get_payload(decode=True) == payload:
                    uploaded.set()
                    return self.send("<p>Upload verified</p>")
            self.send_error(403)

    with http.server.ThreadingHTTPServer((host, 0), Fixture) as endpoint:
        threading.Thread(target=endpoint.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.environ["CHROME_BIN"], headless=False,
                                     env={**os.environ, "DISPLAY": f":{number}"}, args=["--disable-save-password-bubble"])
        try:
            remote = browser.new_page()
            remote.set_default_timeout(8000)
            url = f"http://{host}:{endpoint.server_port}"
            remote.route("**/*", lambda r: r.continue_() if r.request.url.startswith(url + "/") else r.abort())
            remote.goto(url)
            remote.bring_to_front()
            remote.locator("input").focus()
            # Xvfb has no window manager. Explicitly focus the disposable browser.
            subprocess.run(["xdotool", "search", "--onlyvisible", "--class", "chrome", "windowfocus", "--sync"],
                           env={**os.environ, "DISPLAY": f":{number}"}, timeout=5, check=True)
            keys = page.locator("#privateKeys")
            for ch in [*pin, "Enter"]:
                keys.get_by_role("button", name=ch, exact=True).click()
            sample = tmp / "fixture.bin"
            sample.write_bytes(payload)
            remote.locator('input[type=file]').set_input_files(sample)
            remote.get_by_role("button", name="Upload").focus()
            keys.get_by_role("button", name="Enter", exact=True).click()
            expect(remote.locator("p")).to_have_text("Upload verified")
            assert uploaded.is_set()
            expect(page.locator("#privateStatus")).to_contain_text("Agent stopped")
            assert pin not in page.locator("body").inner_text()
            print("PASS private remote keyboard login, session-bound multipart bytes, agent remains stopped", flush=True)
        finally:
            browser.close()
            endpoint.shutdown()


with ExitStack() as stack:
    tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
    http, https, rfb, ws = ports()
    origin = f"https://{host}:{https}"
    cert, key = str(tmp / "test.pem"), str(tmp / "key.pem")
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost",
                    "-addext", "subjectAltName=IP:127.0.0.1"], check=True, stderr=subprocess.DEVNULL)
    base = {"PATH": os.environ["PATH"], "HOME": str(tmp), "LANG": "C.UTF-8"}

    def launch(*args, stdout=subprocess.DEVNULL, **env):
        proc = subprocess.Popen(args, env={**base, **env}, stdout=stdout)
        stack.callback(finish, proc)
        return proc

    def wait_server(proc, port):
        for _ in range(150):
            if proc.poll() is not None:
                raise RuntimeError(f"{proc.args[0]} exited before becoming ready")
            try:
                with socket.create_connection((host, port), timeout=0.2):
                    return
            except OSError:
                time.sleep(0.05)
        raise TimeoutError(f"port {port}")

    display = launch("Xvfb", "-displayfd", "1", "-screen", "0", "640x480x24",
                     "-nolisten", "tcp", stdout=subprocess.PIPE)
    assert select.select([display.stdout], [], [], 10)[0]
    number = int(display.stdout.readline())
    paint, expect_key = test_display(stack, number)
    colors = [0xED3030, 0x28D965, 0x3250E0, 0xF6CE28]
    vnc = launch("x11vnc", "-display", f":{number}", "-localhost", "-listen", host,
                 "-no6", "-rfbport", str(rfb), "-nopw", "-forever", "-nosel", "-quiet")
    wait_server(vnc, rfb)
    bridge = launch("websockify", f"{host}:{ws}", f"{host}:{rfb}")
    wait_server(bridge, ws)
    secret = secrets.token_hex(32)
    app = launch("node", "server.mjs", HOST=host, PORT=str(http), APP_ORIGIN=origin,
                 DB_PATH=str(tmp / "fixture.sqlite"), LORD_PRIVATE_BROWSER="1", LORD_TENANT_LIVE="1",
                 LORD_TENANT_OWNERS="*", LORD_TENANT_KEY=secret,
                 LORD_NOVNC_ROOT=os.environ["LORD_NOVNC_ROOT"])
    wait_server(app, http)
    proxy_mode = tmp / "proxy-mode"
    proxy_mode.write_text("pass")
    relay = launch("node", "test/tenant-novnc-relay.mjs", GITHUB_ACTIONS="true",
                   PROXY_MODE=str(proxy_mode),
                   RUNNER_ENVIRONMENT="github-hosted", HTTP_PORT=str(http), HTTPS_PORT=str(https),
                   WS_PORT=str(ws), LORD_TENANT_KEY=secret, TLS_KEY=key, TLS_CERT=cert)
    wait_server(relay, https)

    pw = stack.enter_context(sync_playwright())
    chrome = pw.chromium.launch(executable_path=os.environ["CHROME_BIN"])
    stack.callback(chrome.close)
    fixture = {"handle": "view.fixture", "password": secrets.token_hex(20)}

    def check_viewer(block_wss, stall=False):
        transport = ("stalled WSS" if stall else "unavailable WSS") if block_wss else "WSS"
        print(f"Testing private viewer via {transport}", flush=True)
        proxy_mode.write_text(("stall" if stall else "refuse") if block_wss else "pass")
        context = chrome.new_context(ignore_https_errors=True, service_workers="block",
                                     locale="en-US", viewport={"width": 390, "height": 844})
        context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
        api = context.request
        module = origin + "/viewer/core/rfb.js"
        assert (api.get(module)).status == 404
        auth = api.post(origin + ("/api/login" if block_wss else "/api/register"),
                        headers={"Origin": origin}, data=fixture)
        assert auth.status == 200, auth.status
        if block_wss:
            # Logout revoked the viewer, but the single private runtime stays paused.
            # The same owner, in a new session, can explicitly stop it before reuse.
            binding = api.get(origin + "/api/state").json()["browserBinding"]
            stopped = api.post(origin + "/api/browser", headers={"Origin": origin},
                               data={"action": "stop", "binding": binding})
            assert stopped.status == 200 and stopped.json()["mode"] == "off"
        page = context.new_page()
        page.set_default_timeout(12000)
        imports = {}
        relay_posts = set()
        errors = []

        def track(response):
            path = urlsplit(response.url).path
            if path.startswith("/viewer/"):
                imports[path] = response.status
            if path.startswith("/api/browser/view/") and response.request.method == "POST" and response.ok:
                relay_posts.add(path.rsplit("/", 1)[-1])

        page.on("response", track)
        page.on("pageerror", lambda err: errors.append(err.name))
        document = page.goto(origin + "/#agent")
        policy = document.headers["content-security-policy"].split("; ")
        assert [rule for rule in policy if "data:" in rule] == ["img-src 'self' data:"]
        assert "default-src 'self'" in policy and "object-src 'none'" in policy
        initial = paint(colors)
        page.locator("#openBrowser").click()
        started = time.monotonic()
        page.locator("[data-action=private]").click()
        expect(page.locator("#privateStatus")).to_contain_text("Agent stopped", timeout=22000)
        if stall:
            assert time.monotonic() - started >= 9, "Expected the handshake deadline to elapse"
        expect(page.locator("#privateScreen canvas").first).to_be_visible()
        expect_pixels(page, initial)
        expect_pixels(page, paint(colors[::-1]))
        keyboard = page.get_by_role("button", name="Keyboard", exact=True)
        keyboard.click()
        expect(page.locator("#privateKeys")).to_be_visible()
        keyboard.click()
        expect(page.locator("#privateKeys")).to_be_hidden()
        keyboard.click()
        letter = "t" if stall else "h" if block_wss else "k"
        page.locator("#privateKeys").get_by_role("button", name=letter, exact=True).click()
        expect_key(page, letter)
        if block_wss:
            assert {"open", "read", "write"} <= relay_posts, relay_posts
        else:
            assert not relay_posts, "The baseline must exercise real WebSocket transport"
            private_roundtrip(pw, page, number, tmp)
        assert imports.get("/viewer/core/rfb.js") == 200
        assert any(path.startswith("/viewer/vendor/") for path in imports)
        assert all(status == 200 for status in imports.values()), imports
        page.locator("[data-action=extend]").click()
        expect(page.locator("#privateStatus")).to_contain_text("remaining time")
        logout = api.post(origin + "/api/logout", headers={"Origin": origin}, data={})
        assert logout.status == 200
        expect(page.locator("#privateScreen canvas")).to_have_count(0)
        expect(page.locator("#privateKeys")).to_have_count(0)
        expect(page.locator("#privateStatus")).to_contain_text("Viewer closed")
        assert api.get(module).status == 404
        assert not errors, errors
        context.close()
        print(f"PASS real noVNC ({len(imports)} JS modules), {transport}, two rendered frames, remote key, renewal and logout on mobile Chromium", flush=True)

    check_viewer(block_wss=False)
    check_viewer(block_wss=True)
    check_viewer(block_wss=True, stall=True)
faulthandler.cancel_dump_traceback_later()
