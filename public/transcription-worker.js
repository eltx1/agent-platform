// Dedicated module worker. Each job owns a single-threaded WASM runtime.
// The only network operations are fixed, same-origin model and runtime reads.
// See docs/speech-licenses.md for the runtime and model licenses.
const RATE = 16000;
const ASSETS = '/api/speech-assets/';
const RUNTIME = 'whisper-6c8c1b9a.js';
const WASM = {
  name: 'whisper-b59f4540.wasm', bytes: 4732910,
  digest: 'b59f45402049480b1ecc697cacb1ea1cdbe47022e0db74d5bdcd0b194e27ab72',
};
const BASE = {
  name: 'base-422f1ae4.bin', bytes: 59707625,
  digest: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898',
};
const SMALL = {
  name: 'small-ae85e4a9.bin', bytes: 190085487,
  digest: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
};

function checkAudio(samples) {
  if (!(samples instanceof Float32Array) || samples.length > 120 * RATE) return 'unsupported';
  // Skip silence and DC offsets without fetching a model. Require at least
  // three active 20 ms frames, but allow quiet speech and long gaps.
  const frame = RATE / 50;
  let active = 0;
  for (let i = 0; i < samples.length; i += frame) {
    const count = Math.min(frame, samples.length - i);
    let sum = 0, squares = 0;
    for (let j = i; j < i + count; j++) {
      const value = samples[j];
      if (!Number.isFinite(value)) return 'unsupported';
      sum += value;
      squares += value * value;
    }
    if (count === frame && squares / frame - (sum / frame) ** 2 > 0.0005 ** 2) active++;
  }
  if (active < 3 || samples.length < RATE / 5) return 'no-speech';
  return null;
}

// The asset endpoint authenticates the pinned module before serving it.
// Bound and verify both large binaries again before using them in WASM.
export async function readBinary(asset, progress) {
  const response = await fetch(ASSETS + asset.name, {
    mode: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (response.status !== 200 || !response.body) throw Error('download');
  const reader = response.body.getReader();
  const bytes = new Uint8Array(asset.bytes);
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > bytes.length) throw Error('download');
      bytes.set(value, offset);
      offset += value.byteLength;
      progress(offset);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  if (offset !== asset.bytes) throw Error('download');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, x => x.toString(16).padStart(2, '0')).join('') !== asset.digest) throw Error('download');
  return bytes;
}

async function loadRuntime(model, progress, verified) {
  progress(0);
  const { default: create } = await import(ASSETS + RUNTIME);
  const total = WASM.bytes + model.bytes;
  const wasmBinary = await readBinary(WASM, n => progress(100 * n / total));
  const weights = await readBinary(model, n => progress(100 * (WASM.bytes + n) / total));
  verified();
  // This Emscripten build ignores wasmBinary. Supply an instance explicitly
  // so it cannot issue a second, unversioned fetch for whisper-node.wasm.
  const binary = await WebAssembly.compile(wasmBinary);
  const runtime = await create({
    instantiateWasm(imports, ready) { ready(new WebAssembly.Instance(binary, imports)); },
    print() {}, printErr() {},
  });
  runtime.FS.writeFile('/model.bin', weights, { canOwn: true });
  const context = await runtime.__wasm_init_whisper('/model.bin', false, false, '', -1);
  runtime.FS.unlink('/model.bin');
  if (!context.ok) throw Error('engine');
  return { runtime, id: context.id };
}

function progressReporter(post, phase) {
  let previous = -1;
  return value => {
    const percent = Math.min(100, Math.floor(value));
    if (percent > previous) {
      previous = percent;
      post({ type: 'progress', phase, percent });
    }
  };
}

// Whisper can hallucinate a cyclic phrase or token on noise. Never forward
// an unbounded transcript or guess missing content from the preceding text.
export function speechResult(raw, duration) {
  const segments = [];
  let last = '', repeats = 0;
  for (const item of raw) {
    const start = Math.max(0, item.t0 / 1000);
    const end = Math.min(duration, item.t1 / 1000);
    if (!(end > start)) continue;
    const text = item.text
      .replace(/[\[(](?:blank[ _]audio|no[ _](?:audio|speech)|silence|inaudible|music|applause|صمت|موسيقى)[\])]|<\|nospeech\|>/giu, ' ')
      .replace(/\s+/gu, ' ').trim();
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    if (item.noSpeechProb > 0.6 && item.avgLogprob < -1) continue;
    if (/(.)\1{8,}/u.test(text) || /(?:^| )([^ ]+(?: [^ ]+){0,5})(?: \1){4,}(?: |$)/u.test(text)) continue;
    repeats = text === last ? repeats + 1 : 1;
    last = text;
    if (repeats > 3) continue;
    segments.push({ start, end, text });
  }
  if (!segments.length || (repeats > 3 && segments.length === 3)) return { type: 'error', error: 'no-speech' };
  return { type: 'result', text: segments.map(s => s.text).join(' '), segments };
}

// A long Arabic track with extended quiet gaps can cause the decoder to
// repeat a single phrase across unrelated utterances. Only split at actual
// pauses. Keep the untrimmed sample offsets as the source of cue times.
export function speechRanges(samples, lang) {
  const end = samples.length;
  const frame = RATE / 50, pauses = [];
  let quiet = 0, first = end, last = 0;
  for (let i = 0; i + frame <= end; i += frame) {
    let power = 0;
    for (let j = i; j < i + frame; j++) power += samples[j] ** 2;
    if (power < frame * 0.003 ** 2) quiet += frame;
    else {
      if (last && quiet >= 10 * frame) pauses.push(i - quiet / 2);
      first = Math.min(first, i);
      last = i + frame;
      quiet = 0;
    }
  }
  // Prevent predicted words in extended leading and trailing silence. Do
  // not trim a quiet recording wholesale. Retain context for soft phonemes.
  if (!last) return [[0, end]];
  let from = first > RATE / 2 ? first - 8 * frame : 0;
  const stop = end - last > RATE / 2 ? last + 8 * frame : end;
  if (lang !== 'ar' || end <= 15 * RATE) return [[from, stop]];
  const result = [];
  for (const at of pauses) {
    if (at - from < RATE * 5 || stop - at < RATE * 4) continue;
    result.push([from, at]);
    from = at;
  }
  result.push([from, stop]);
  return result;
}

// A single successful decode can still omit a whole sentence. Surface
// substantial audio between cues for review, without judging it as speech
// or manufacturing words. Ignore modest timing jitter at either edge and
// isolated clicks. Keep the source sample clock and remove DC per frame.
export function uncoveredAudio(samples, segments) {
  const frame = RATE / 50, margin = 10 * frame, gaps = [];
  const inspect = (start, end) => {
    if (end - start < 30 * frame) return;
    let first, last, active = 0;
    const finish = () => {
      if (active >= 30) gaps.push({ start: first / RATE, end: last / RATE });
      active = 0;
    };
    for (let i = start; i + frame <= end; i += frame) {
      let sum = 0, squares = 0;
      for (let j = i; j < i + frame; j++) {
        sum += samples[j];
        squares += samples[j] ** 2;
      }
      if (squares / frame - (sum / frame) ** 2 > 0.006 ** 2) {
        if (!active) first = i;
        last = i + frame;
        active++;
      } else if (active && i - last >= 12 * frame) finish();
    }
    finish();
  };
  let cursor = 0;
  for (const cue of [...segments].sort((a, b) => a.start - b.start)) {
    inspect(cursor, Math.round(cue.start * RATE) - margin);
    cursor = Math.max(cursor, Math.round(cue.end * RATE) + margin);
  }
  inspect(cursor, samples.length);
  return gaps;
}

export async function transcribe(data, post) {
  const { samples, language, quality = 'base' } = data ?? {};
  const lang = typeof language === 'string' ? language.toLowerCase().split('-')[0] : '';
  const fail = error => post({ type: 'error', error });
  if (!['ar', 'en', 'fr', 'de', 'es'].includes(lang) || !['small', 'base'].includes(quality)) return fail('unsupported');
  const invalid = checkAudio(samples);
  if (invalid) return fail(invalid);
  if (!globalThis.crypto?.subtle || !globalThis.WebAssembly) return fail('unsupported');
  let failure = 'download';
  try {
    const model = quality === 'small' ? SMALL : BASE;
    const progress = progressReporter(post, 'recognizing');
    const { runtime, id } = await loadRuntime(model, progressReporter(post, 'loading'), () => {
      failure = 'engine';
      progress(0);
    });
    const segments = [], gaps = [];
    try {
      for (const [from, to] of speechRanges(samples, lang)) {
        const part = samples.subarray(from, to);
        if (checkAudio(part)) continue;
        const result = await runtime.__wasm_transcribe(id, part, {
          language: lang, translate: false, maxThreads: 1, audioCtx: 'auto',
          bestOf: 1, temperature: 0, temperatureInc: 0,
          onProgress: p => progress((100 * from + p * part.length) / samples.length),
        });
        if (!result.ok || result.isAborted) return fail('engine');
        const decoded = speechResult(result.segments, part.length / RATE);
        if (decoded.error) gaps.push({ start: from / RATE, end: to / RATE });
        else for (const gap of uncoveredAudio(part, decoded.segments)) {
          gaps.push({ start: from / RATE + gap.start, end: Math.min(to / RATE, from / RATE + gap.end) });
        }
        for (const cue of decoded.segments || []) {
          segments.push({ start: from / RATE + cue.start, end: from / RATE + cue.end, text: cue.text });
        }
      }
    } finally {
      runtime.__wasm_free_whisper(id);
    }
    if (!segments.length) return fail('no-speech');
    progress(100);
    post({ type: 'result', text: segments.map(s => s.text).join(' '), segments, gaps });
  } catch {
    fail(failure);
  }
}

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  self.addEventListener('message', event => transcribe(event.data, message => self.postMessage(message)), { once: true });
}
