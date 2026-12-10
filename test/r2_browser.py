"""Exercise real cross-origin browser transport against two loopback origins."""
import hashlib
import hmac
import json
import os
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
CLIP = b"browser transport fixture"
KEY_ID, SECRET = "fixture", "local-browser-fixture"
ACCOUNT = "0" * 32
OBJECT = "ac5abc31-6aed-4c5a-be1e-c84603bbd586"


def valid_signature(path, headers):
    url = urlsplit(path)
    params = dict(parse_qsl(url.query))
    signature = params.pop("X-Amz-Signature")
    assert params["X-Amz-SignedHeaders"] == "content-length;content-type;host;if-none-match"
    assert params["X-Amz-Algorithm"] == "AWS4-HMAC-SHA256"
    assert url.path == "/browser-fixture/social/source/" + OBJECT + ".mp4"
    stamp = params["X-Amz-Date"]
    scope = stamp[:8] + "/auto/s3/aws4_request"
    assert params["X-Amz-Credential"] == KEY_ID + "/" + scope
    # Both origins are loopback. Reconstruct the original signer hostname here.
    host = ACCOUNT + ".r2.cloudflarestorage.com"
    canonical_headers = (f"content-length:{headers['Content-Length']}\ncontent-type:{headers['Content-Type']}\n"
                         f"host:{host}\nif-none-match:{headers['If-None-Match']}\n")
    canonical = "\n".join(["PUT", url.path, urlencode(sorted(params.items())), canonical_headers,
                           params["X-Amz-SignedHeaders"], "UNSIGNED-PAYLOAD"])
    string = "\n".join(["AWS4-HMAC-SHA256", stamp, scope, hashlib.sha256(canonical.encode()).hexdigest()])
    key = ("AWS4" + SECRET).encode()
    for component in scope.split("/"):
        key = hmac.digest(key, component.encode(), "sha256")
    return hmac.compare_digest(signature, hmac.new(key, string.encode(), "sha256").hexdigest())


def main():
    sign = """
      import {videoR2} from './lib/video-r2.mjs';
      const r2=videoR2({VIDEO_R2_ACCOUNT_ID:process.argv[1],VIDEO_R2_BUCKET:'browser-fixture',
        VIDEO_R2_ACCESS_KEY_ID:process.argv[2],VIDEO_R2_SECRET_ACCESS_KEY:process.argv[3]});
      console.log(JSON.stringify(r2.upload(process.argv[4],Number(process.argv[5]),600)));
    """
    signed = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", sign,
                        ACCOUNT, KEY_ID, SECRET, OBJECT, str(len(CLIP))], cwd=ROOT, text=True))
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def respond(self, content=b"", mime="application/json", status=200, headers=None):
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(content)))
            for key, value in (headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(content)

        def do_OPTIONS(self):
            assert self.server is bucket and self.headers["Origin"] == origin
            seen.append("preflight")
            self.respond(headers={"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "PUT",
                                  "Access-Control-Allow-Headers": "Content-Type, If-None-Match, Content-Length"})

        def do_PUT(self):
            assert self.server is bucket and self.headers["Origin"] == origin
            assert valid_signature(self.path, self.headers)
            assert self.headers["If-None-Match"] == "*" and self.headers["Cookie"] is None
            assert self.rfile.read(int(self.headers["Content-Length"])) == CLIP
            status = 412 if "put" in seen else 200
            seen.append("put")
            self.respond(status=status, headers={"Access-Control-Allow-Origin": origin})

        def do_POST(self):
            assert self.server is app and self.headers["Cookie"] == "workspace=fixture"
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if self.path == "/api/videos/prepare":
                assert data["bytes"] == len(CLIP) and data["type"] == "video/mp4" and data["request"]
                target = urlsplit(signed["url"])
                result = dict(signed, transport="r2", id=OBJECT, state="awaiting",
                              url=bucket_url + target.path + "?" + target.query)
            elif self.path == "/api/videos/complete":
                assert data["id"] == OBJECT
                seen.append("complete")
                result = dict(id=OBJECT, state="queued")
            else:
                return self.respond(status=404)
            self.respond(json.dumps(result).encode())

        def do_GET(self):
            if self.path.startswith("/api/videos/status?id=" + OBJECT):
                seen.append("poll")
                self.respond(json.dumps(dict(id=OBJECT, state="ready")).encode())
            elif self.path == "/social-video.js":
                self.respond((ROOT / "public/social-video.js").read_bytes(), "text/javascript")
            else:
                self.respond(b"""<section></section><button>Publish</button><output></output>
                  <script type="module">
                   import {videoComposer} from '/social-video.js';
                   const v=videoComposer(document.querySelector('section'),()=> 'en');
                   document.querySelector('button').onclick=async()=>{
                     const data={}; await v.attach(data); document.querySelector('output').textContent=JSON.stringify(data);
                   };
                  </script>""", "text/html")

    app, bucket = (ThreadingHTTPServer(("127.0.0.1", 0), Handler) for _ in range(2))
    origin, bucket_url = (f"http://127.0.0.1:{server.server_port}" for server in (app, bucket))
    try:
        for server in (app, bucket):
            threading.Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.environ.get("CHROME_BIN"), args=["--no-sandbox"])
            page = browser.new_page()
            for _ in range(2):
                page.goto(origin)
                page.evaluate("document.cookie='workspace=fixture'")
                page.locator("input[type=file]").set_input_files(dict(name="clip.mp4", mimeType="video/mp4", buffer=CLIP))
                page.locator("input:not([type=file])").fill("Fixture")
                page.get_by_role("button", name="Publish").click()
                page.wait_for_function("document.querySelector('output').textContent.length > 0")
                assert json.loads(page.locator("output").inner_text()) == {"video": {"id": OBJECT, "description": "Fixture"}}
            browser.close()
        assert "preflight" in seen and seen.count("put") == seen.count("complete") == seen.count("poll") == 2
        print("Chromium direct CORS PUT, SigV4, exact length, cookie isolation, conditional replay and polling passed.")
    finally:
        for server in (app, bucket):
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
