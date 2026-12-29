import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readBinary, speechResult, transcribe } from '../public/transcription-worker.js';
import { speechAssets } from '../lib/speech-assets.mjs';

test('worker requests match the pinned asset names, lengths and digests', async () => {
  const source = await readFile(new URL('../public/transcription-worker.js', import.meta.url), 'utf8');
  for (const [name, asset] of Object.entries(speechAssets)) {
    assert.ok(name.includes(asset.sha256.slice(0, 8)));
    assert.ok(source.includes("'" + name + "'"));
    if (!name.endsWith('.js')) {
      assert.ok(source.includes('bytes: ' + asset.size));
      assert.ok(source.includes(asset.sha256));
    }
  }
});

test('only a complete binary with the expected digest is usable', async t => {
  const data = new Uint8Array([1, 2, 3, 4]);
  const digest = createHash('sha256').update(data).digest('hex');
  const asset = { name: 'asset.bin', bytes: data.length, digest };
  let payload = data;
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(payload));
  const progress = [];
  assert.deepEqual(await readBinary(asset, n => progress.push(n)), data);
  assert.equal(progress.at(-1), 4);
  assert.deepEqual(request.mock.calls[0].arguments, ['/api/speech-assets/asset.bin', {
    mode: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
  }]);
  for (payload of [data.slice(0, 3), new Uint8Array(4), new Uint8Array(5)]) {
    await assert.rejects(readBinary(asset, () => {}), /download/);
  }
});

test('silence, DC offset, oversized clips and malformed PCM fail before loading', async () => {
  const silence = new Float32Array(16000);
  const bad = new Float32Array(16001);
  bad[16000] = NaN;
  for (const [samples, language, quality, error] of [
    [silence, 'ar-EG', 'small', 'no-speech'],
    [silence.slice().fill(0.05), 'en-US', 'base', 'no-speech'],
    [silence, 'fr', 'base', 'no-speech'],
    [silence, 'de', 'base', 'no-speech'],
    [silence, 'es', 'base', 'no-speech'],
    [new Float32Array(120 * 16000 + 1), 'ar', 'small', 'unsupported'],
    [new Int16Array(16000), 'ar', 'base', 'unsupported'],
    [bad, 'ar', 'base', 'unsupported'],
    [silence, '../x', 'base', 'unsupported'],
    [silence, 'ar', '../x', 'unsupported'],
  ]) {
    const messages = [];
    await transcribe({ samples, language, quality }, m => messages.push(m));
    assert.deepEqual(messages, [{ type: 'error', error }]);
  }
});

test('timestamps convert from milliseconds to bounded seconds and remove noise tags', () => {
  const raw = [
    { t0: -10, t1: 1350, text: ' [MUSIC]  مساء  الخير ' },
    { t0: 1350, t1: 1500, text: '[BLANK_AUDIO]' },
    { t0: 1500, t1: 6000, text: ' Welcome [NO_SPEECH]' },
    { t0: 7000, t1: 9000, text: 'outside clip' },
  ];
  assert.deepEqual(speechResult(raw, 4), {
    type: 'result', text: 'مساء الخير Welcome', segments: [
      { start: 0, end: 1.35, text: 'مساء الخير' },
      { start: 1.5, end: 4, text: 'Welcome' },
    ],
  });
});

test('empty windows, low confidence speech and decoding loops do not become dialogue', () => {
  const segment = { t0: 0, t1: 1000 };
  for (const raw of [
    [],
    [{ ...segment, text: '(silence) [صمت] [BLANK_AUDIO] <|nospeech|>' }],
    [{ ...segment, text: 'noise', noSpeechProb: 0.9, avgLogprob: -1.5 }],
    [{ ...segment, text: 'أهلاااااااااااااااا' }],
    [{ ...segment, text: 'صباح الخير '.repeat(8) }],
    Array.from({ length: 12 }, (_, i) => ({ text: 'كلام', t0: i * 100, t1: i * 100 + 100 })),
  ]) assert.deepEqual(speechResult(raw, 2), { type: 'error', error: 'no-speech' });
  assert.equal(speechResult([{ ...segment, text: 'لا لا', noSpeechProb: 0.7, avgLogprob: -0.4 }], 2).text, 'لا لا');
});

test('audio omitted inside a successful decode is timed without relabelling pauses or overlapping cues', async()=>{
  const {uncoveredAudio}=await import('../public/transcription-worker.js');
  const samples=new Float32Array(16000*9);
  // A pause with a DC offset and a brief click is not a warning.
  samples.fill(.09);
  samples[3*16000]=.95;
  const cues=[{start:7.8,end:8.8},{start:.8,end:1.3},{start:.9,end:1.7}];
  assert.deepEqual(uncoveredAudio(samples,cues),[]);
  for(const [start,end] of [[.8,1.87],[2,3.32],[5,5.3],[6,6.4],[7.6,9]]){
    for(let i=start*16000;i<end*16000;i+=2)samples[i]=-.09;
  }
  assert.deepEqual(uncoveredAudio(samples,cues),[{start:2,end:3.32}]);
  assert.deepEqual(uncoveredAudio(samples,[{start:0,end:9}]),[]);
  // Whole-file omissions before the first cue and after the last are kept.
  assert.deepEqual(uncoveredAudio(samples,[{start:1.4,end:7.9}]),[{start:8.1,end:9}]);
});
