"""Offline voice bench with human recordings and simulated chat. Never uses a device mic or provider API.

Use Python 3.12, Playwright and CHROME_BIN. English uses pocketsphinx 5.0.4,
ffmpeg with flite, and the test/data/librivox folder from PocketSphinx 5.1.1.
Egyptian Arabic uses pywhispercpp 1.5.3, espeakng-loader 0.2.4 and a local
ggml-tiny-q5_1.bin or ggml-small-q5_1.bin from ggerganov/whisper.cpp.
No audio or model is bundled. To compare recognizers on the same recordings
pass --arabic-model with each weight path and the same --arabic-clips count.
For the Egyptian benchmark supply the first five (or twelve) WAV files from
train/audio_shard_0000.tar and a .wav.txt per file with the transcription
from the pipe-separated metadata.csv. EGYSpeak by MohamedGomaa30,
https://huggingface.co/datasets/MohamedGomaa30/EGYSpeak/tree/59c40fc6833382a743c180f50addcda5edaa47c3
CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ . The Egyptian
references are machine transcripts. Scores measure disagreement on these
clips, not accuracy on Android or iOS. The edited handoff uses reference
text to simulate manual corrections. Only aggregate counts are printed.
"""
import argparse
import os
from pathlib import Path
import subprocess
import wave

from playwright.sync_api import expect, sync_playwright


EGYPTIAN = ("001IWH_1218", "0033Cm_41", "003d1D_1413", "004HUm_945", "006EX5_149", "006vFl_1911",
            "007C7A_485", "007VkI_169", "008bwY_696", "009beD_913", "00AgZT_210", "00BRWE_104")
MODELS = {
    "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7": "tiny-q5_1",
    "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb": "small-q5_1",
}


def offline_arabic(weights):
    import hashlib
    from pywhispercpp.model import Model
    with weights.open("rb") as model:
        name = MODELS.get(hashlib.file_digest(model, "sha256").hexdigest())
        if not name:
            raise ValueError("Expected local multilingual Whisper tiny or small q5_1 weights")
    print("Offline model", name, flush=True)
    return Model(str(weights.resolve(strict=True)), n_threads=2, language="ar", print_progress=False,
                 print_timestamps=False, no_context=True, temperature=0., temperature_inc=0.)


def arabic_playback():
    # Synchronous PCM retrieval. This never opens an output device.
    import ctypes as c
    import espeakng_loader as loader
    engine = loader.load_library()
    samples = []
    rate = engine.espeak_Initialize(2, 0, os.fsencode(Path(loader.get_data_path()).parent), 0)
    if rate <= 0 or engine.espeak_SetVoiceByName(b"ar"):
        raise RuntimeError("eSpeak Arabic voice unavailable")

    @c.CFUNCTYPE(c.c_int, c.c_void_p, c.c_int, c.c_void_p)
    def capture(buffer, size, _):
        if buffer and size > 0:
            samples.append(c.string_at(buffer, 2*size))
        return 0

    def generate(text):
        engine.espeak_SetSynthCallback(capture)
        samples.clear()
        encoded = text.encode("utf-8")
        if engine.espeak_Synth(encoded, c.c_size_t(len(encoded)+1), 0, 1, 0, 1, None, None):
            raise RuntimeError("Synthesis failed")
        return b"".join(samples)

    return generate, engine.espeak_Terminate


def recognize(path, model):
    with wave.open(str(path)) as source:
        if (source.getnchannels(), source.getframerate(), source.getsampwidth()) != (1, 16000, 2):
            raise ValueError("Expected 16 kHz mono PCM16")
        samples = source.getnframes()
        if not 0 < samples <= 60 * 16000:
            raise ValueError("Expected a short recording")
        if model:
            import numpy as np
            audio = np.frombuffer(source.readframes(samples), dtype="<i2").astype("float32") / 32768
            return " ".join(s.text for s in model.transcribe(audio)).strip(), samples
        from pocketsphinx import Decoder
        decoder = Decoder(samprate=16000, loglevel="ERROR")
        decoder.start_utt()
        while chunk := source.readframes(1600):
            decoder.process_raw(chunk, False, False)
        decoder.end_utt()
        hypothesis = decoder.hyp()
        return hypothesis.hypstr if hypothesis else "", samples


def check(folder, weights, clips=5):
    model = offline_arabic(weights) if weights else None
    files = ([folder / (name+".wav") for name in EGYPTIAN[:clips]] if model else
             sorted(folder.glob("sense_and_sensibility_01_austen_64kb-*.wav")))
    if not files:
        raise ValueError("Expected PocketSphinx test/data/librivox audio and reference texts")
    # Decode before opening the references. No transcript hints or grammar.
    recordings = [recognize(path, model) for path in files]
    generate, close = arabic_playback() if model else (None, None)
    reply = "وصلت رسالتك." if model else "Thanks for your message."
    locale = "ar-EG" if model else "en-US"
    public = Path(__file__).resolve().parents[1] / "public"
    html = (public / "index.html").read_text()
    dialog = html[html.index('<dialog class="creation-dialog" id="voiceDialog"'):].split("</dialog>", 1)[0]
    site = "http://127.0.0.1/"
    captures = iter(text for text, _ in recordings)
    playback = []
    totals = [0, 0]

    def bridge(packet):
        if packet["action"] == "listen":
            assert packet["lang"] == locale
            return {"event": "done", "text": next(captures, "وقف الصوت" if model else "stop listening")}
        if packet["action"] == "speak":
            assert packet["text"] == reply and packet["lang"] == locale
            data = generate(reply) if model else subprocess.check_output([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                "flite=text=Thanks for your message:voice=slt", "-ar", "16000", "-f", "s16le", "pipe:1"])
            assert len(data) > 16000 and any(data)
            playback.append(len(data))
        return {"event": "done"}

    def fixture(route):
        if route.request.url == site:
            route.fulfill(content_type="text/html", body='<!DOCTYPE html><meta charset="utf-8">'+dialog+"</dialog>")
        elif route.request.url == site+"voice.js":
            route.fulfill(content_type="text/javascript", path=public/"voice.js")
        else:
            route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("CHROME_BIN"), args=["--no-sandbox"])
        page = browser.new_page(viewport={"width": 375, "height": 812}, service_workers="block")
        page.route("**/*", fixture)
        page.expose_function("audioBridge", bridge)
        page.goto(site)
        page.evaluate("""async reply=>{
          window.webkit={messageHandlers:{LordSpeech:{postMessage:window.audioBridge}}};
          const {voiceChat,phraseScore}=await import('/voice.js');
          window.score=phraseScore;
          window.turns=[];
          voiceChat({owner:()=>'local',lang:()=>'en',liveTalk:()=>false,explain:()=>'',request:()=>{throw Error('unexpected call')},
            turn:async(text,delta)=>{window.turns.push(text);delta(reply)}}).open()
        }""", reply)
        page.locator("#voiceLocale").select_option(locale)
        page.locator("#voiceReview").check()
        page.locator("#startVoice").click()
        for index, (path, (hypothesis, _)) in enumerate(zip(files, recordings)):
            expect(page.locator("#voiceEdit")).to_have_value(hypothesis)
            assert page.evaluate("turns.length") == index
            reference = path.with_suffix(".wav.txt" if model else ".txt").read_text().strip()
            result = page.evaluate("text=>score(text,document.querySelector('#voiceEdit').value)", reference)
            totals[0] += result["errors"]
            totals[1] += result["words"]
            if model and index == 4 and len(files) > 5:
                print(f"First five clips, offline WER {totals[0]}/{totals[1]} ({totals[0]/totals[1]:.1%}).")
            page.locator("#voiceEdit").fill(reference)
            page.locator("#voiceSend").click()
            page.wait_for_function("n=>turns.length===n", arg=index+1)
            assert page.evaluate("turns.at(-1)") == reference
        expect(page.locator("#startVoice")).to_be_visible()
        page.locator("#endVoice").click()
        assert len(playback) == len(files)
        browser.close()
    if close:
        close()
    print(f"{locale} recordings: {len(files)} clips, {sum(s for _,s in recordings)/16000:.2f}s, "
          f"offline WER {totals[0]}/{totals[1]} ({totals[0]/totals[1]:.1%}). "
          f"Edited transcript handoffs and simulated voice replies: {len(playback)}/{len(files)}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--arabic-model", type=Path)
    parser.add_argument("--arabic-clips", type=int, choices=(5, len(EGYPTIAN)), default=5)
    args = parser.parse_args()
    check(args.folder, args.arabic_model, args.arabic_clips)
