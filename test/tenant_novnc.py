"""Exercise real noVNC, the app, both WebSocket relays and an empty local X server."""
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
    vnc = launch("x11vnc", "-display", f":{number}", "-localhost", "-listen", host,
                 "-no6", "-rfbport", str(rfb), "-nopw", "-forever", "-nosel", "-quiet")
    wait_server(vnc, rfb)
    bridge = launch("websockify", f"{host}:{ws}", f"{host}:{rfb}")
    wait_server(bridge, ws)
    secret = secrets.token_hex(32)
    app = launch("node", "server.mjs", HOST=host, PORT=str(http), APP_ORIGIN=origin,
                 DB_PATH=str(tmp / "fixture.sqlite"), LORD_PRIVATE_BROWSER="1",
                 LORD_TENANT_OWNERS="*", LORD_TENANT_KEY=secret,
                 LORD_NOVNC_ROOT=os.environ["LORD_NOVNC_ROOT"])
    wait_server(app, http)
    relay = launch("node", "test/tenant-novnc-relay.mjs", GITHUB_ACTIONS="true",
                   RUNNER_ENVIRONMENT="github-hosted", HTTP_PORT=str(http), HTTPS_PORT=str(https),
                   WS_PORT=str(ws), LORD_TENANT_KEY=secret, TLS_KEY=key, TLS_CERT=cert)
    wait_server(relay, https)

    pw = stack.enter_context(sync_playwright())
    chrome = pw.chromium.launch(executable_path=os.environ["CHROME_BIN"])
    stack.callback(chrome.close)
    context = chrome.new_context(ignore_https_errors=True, service_workers="block",
                                 locale="en-US", viewport={"width": 390, "height": 844})
    context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    api = context.request
    module = origin + "/viewer/core/rfb.js"
    assert (api.get(module)).status == 404
    registration = api.post(origin + "/api/register", headers={"Origin": origin},
                            data={"handle": "view.fixture", "password": secrets.token_hex(20)})
    assert registration.status == 200, registration.status
    page = context.new_page()
    page.set_default_timeout(12000)
    imports = {}
    errors = []

    def track(response):
        path = urlsplit(response.url).path
        if path.startswith("/viewer/"):
            imports[path] = response.status

    page.on("response", track)
    page.on("pageerror", lambda err: errors.append(err.name))
    page.goto(origin + "/#agent")
    page.locator("#openBrowser").click()
    page.locator("[data-action=private]").click()
    expect(page.locator("#privateStatus")).to_contain_text("Agent stopped", timeout=15000)
    expect(page.locator("#privateScreen canvas").first).to_be_visible()
    assert imports.get("/viewer/core/rfb.js") == 200
    assert any(path.startswith("/viewer/vendor/") for path in imports)
    assert all(status == 200 for status in imports.values()), imports
    page.locator("[data-action=extend]").click()
    expect(page.locator("#privateStatus")).to_contain_text("remaining time")
    logout = api.post(origin + "/api/logout", headers={"Origin": origin}, data={})
    assert logout.status == 200
    expect(page.locator("#privateScreen canvas")).to_have_count(0)
    expect(page.locator("#privateStatus")).to_contain_text("Viewer closed")
    assert api.get(module).status == 404
    assert not errors, errors
    print(f"PASS real noVNC ({len(imports)} JS modules), HTTPS/WSS, RFB, renewal and logout on mobile Chromium")
