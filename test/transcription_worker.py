"""Opt-in browser benchmark of the transcription worker, including its filters.

Requires Python 3.11+, Playwright Chromium (or CHROME_BIN) and Node 24.
Stage the exact assets named in lib/speech-assets.mjs in a local directory.
For Base, only the JS, WASM and base-*.bin are needed. Keep weights, speech
and reference text outside Git. Each 16 kHz mono PCM16 WAV or little-endian
.raw file needs a UTF-8 .wav.txt or .txt reference. The benchmark measures
the worker on raw PCM before the application's optional microphone gain.

    python3 test/transcription_worker.py --assets /tmp/speech-assets --language ar /tmp/EGYSpeak/00*.wav
    python3 test/transcription_worker.py --assets /tmp/speech-assets --language ar --model both /tmp/EGYSpeak/00*.wav
    python3 test/transcription_worker.py --assets /tmp/speech-assets --language ar --model small /tmp/samples/Elders_*.wav
    python3 test/transcription_worker.py --assets /tmp/speech-assets --language en /tmp/librivox/sense*.wav

No external network, provider, live microphone, or account is needed. Only
aggregate scores are printed. Empty results count as deletions in WER.
"""
import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import threading
import wave

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
CSP = "default-src 'none'; worker-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"


def assets(directory, model):
    manifest = json.loads(subprocess.check_output([
        "node", "--input-type=module", "-e",
        "import {speechAssets} from './lib/speech-assets.mjs';console.log(JSON.stringify(speechAssets))",
    ], cwd=ROOT))
    files = {"/" + name: (ROOT / "public" / name, "text/javascript")
             for name in ["transcription-worker.js", "voice.js"]}
    for name, meta in manifest.items():
        if model != "both" and name.endswith(".bin") and not name.startswith(model + "-"):
            continue
        path = directory / name
        with path.open("rb") as stream:
            if path.stat().st_size != meta["size"] or hashlib.file_digest(stream, "sha256").hexdigest() != meta["sha256"]:
                raise ValueError(f"Unexpected pinned asset: {name}")
        files["/api/speech-assets/" + name] = (path, meta["type"])
    return files


class LocalOnly(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Content-Security-Policy", CSP)
            self.end_headers()
            self.wfile.write(b"<!DOCTYPE html><title>Local worker test</title>")
            return
        if self.path not in self.server.files:
            self.send_error(404)
            return
        path, content_type = self.server.files[self.path]
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(path.stat().st_size))
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "private, max-age=600")
        self.end_headers()
        with path.open("rb") as resource:
            shutil.copyfileobj(resource, self.wfile)

    def log_message(self, *args):
        pass


def recording(path):
    if path.suffix == ".wav":
        with wave.open(str(path), "rb") as source:
            if (source.getnchannels(), source.getframerate(), source.getsampwidth()) != (1, 16000, 2):
                raise ValueError("Use a 16 kHz mono PCM16 WAV")
            data = source.readframes(120 * 16000 + 1)
    elif path.suffix == ".raw":
        with path.open("rb") as source:
            data = source.read(120 * 32000 + 1)
    else:
        raise ValueError("Expected a WAV or raw PCM16 file")
    if not 6400 <= len(data) <= 120 * 32000 or len(data) % 2:
        raise ValueError("Expected 0.2 to 120 seconds of PCM16")
    text = path.with_suffix(path.suffix + ".txt")
    reference = (text if text.exists() else path.with_suffix(".txt")).read_text(encoding="utf-8")
    return base64.b64encode(data).decode("ascii"), reference


RUN = """async ([pcm, target, language, quality]) => {
  const {phraseScore} = await import('/voice.js');
  const bytes = Uint8Array.from(atob(pcm), c => c.charCodeAt(0));
  const samples = Float32Array.from(new Int16Array(bytes.buffer), sample => sample / 32768);
  const worker = new Worker('/transcription-worker.js', {type: 'module'});
  let timer;
  try {
    const result = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('timeout')), 600000);
      worker.onerror = () => reject(Error('worker failed'));
      worker.onmessage = ({data}) => {
        if (data.type === 'progress') return;
        if (data.type === 'result') resolve(data.text);
        else if (data.error === 'no-speech') resolve('');
        else reject(Error(data.error));
      };
      worker.postMessage({samples, language, quality}, [samples.buffer]);
    });
    return {...phraseScore(target, result), empty: !result, seconds: bytes.length / 32000};
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets", required=True, type=Path)
    parser.add_argument("--model", choices=("base", "small", "both"), default="base")
    parser.add_argument("--language", choices=("ar", "en", "fr", "de", "es"), required=True)
    parser.add_argument("files", type=Path, nargs="+")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalOnly) as server, sync_playwright() as playwright:
        server.files = assets(args.assets, args.model)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = playwright.chromium.launch(executable_path=os.environ.get("CHROME_BIN"))
        page = browser.new_page()
        origin = f"http://127.0.0.1:{server.server_port}"
        page.goto(origin)
        models = ["base", "small"] if args.model == "both" else [args.model]
        scores = {model: [] for model in models}
        for path in args.files:
            audio, target = recording(path)
            for model in models:
                scores[model].append(page.evaluate(RUN, [audio, target, args.language, model]))
        browser.close()
        server.shutdown()
    for model, rows in scores.items():
        words = sum(row["words"] for row in rows)
        errors = sum(row["errors"] for row in rows)
        empty = sum(row["empty"] for row in rows)
        seconds = sum(row["seconds"] for row in rows)
        print(f"{model} {args.language}, {len(rows)} clips, {seconds:.2f}s, "
              f"{empty} empty, WER {errors}/{words} ({100 * errors / words:.1f}%)")
    if args.model == "both":
        changes = [b["errors"] - a["errors"] for a, b in zip(scores["base"], scores["small"], strict=True)]
        print(f"Small vs Base by clip, fewer errors {sum(d < 0 for d in changes)}, "
              f"equal {changes.count(0)}, more errors {sum(d > 0 for d in changes)}")


if __name__ == "__main__":
    main()
