import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeSpeech,speechSupported} from '../public/offline-speech.js';
function setup(t){
  const previous=new Map();
  function install(key,value){previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));globalThis[key]=value}
  t.after(()=>{for(const [key,old] of previous){if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key]}});
  class Clip{
    constructor(seconds=1,signal=.1){
      this.duration=seconds;this.numberOfChannels=1;this.sampleRate=16000;
      this.pcm=new Float32Array(seconds*16000).fill(signal);
    }
    getChannelData(){return this.pcm}
  }
  const workers=[];
  install('AudioBuffer',Clip);
  install('OfflineAudioContext',class{});
  install('Worker',class{
    constructor(url,options){
      assert.equal(options.type,'module');assert.equal(url.pathname.split('/').pop(),'transcription-worker.js');
      workers.push(this);
    }
    postMessage(data,transfer){this.sent=structuredClone(data,{transfer})}
    terminate(){this.terminated=true}
  });
  return {Clip,workers};
}
test('microphone and video use one cancellable local worker with primary language and bounded cues',async t=>{
  const {Clip,workers}=setup(t);
  const controller=new AbortController(),events=[],clip=new Clip();
  assert.ok(speechSupported());
  const task=recognizeSpeech(clip,'ar-EG',controller.signal,e=>events.push(e),{quality:'small'});
  await assert.rejects(recognizeSpeech(clip,'en-US'),/busy/);
  const [worker]=workers;
  assert.equal(worker.sent.language,'ar');assert.equal(worker.sent.quality,'small');
  assert.equal(worker.sent.samples.length,16000);assert.equal(clip.pcm.length,16000);
  worker.onmessage({data:{type:'progress',phase:'loading',percent:101}});
  worker.onmessage({data:{type:'result',text:' سلام ',segments:[{start:-1,end:2,text:' سلام '},{start:5,end:3,text:'x'},null]}});
  assert.deepEqual(await task,{text:'سلام',segments:[{start:0,end:1,text:'سلام'}]});
  assert.deepEqual(events,[{phase:'loading',percent:100}]);assert.ok(worker.terminated);
  const next=recognizeSpeech(clip,'en-US',controller.signal);
  await new Promise(resolve=>setImmediate(resolve));controller.abort();
  await assert.rejects(next,{name:'AbortError'});assert.ok(workers[1].terminated);
  await assert.rejects(recognizeSpeech(clip,'en-US',controller.signal),{name:'AbortError'});
  assert.equal(workers.length,2);
});
test('silence, invalid samples and oversized audio skip the model, failed downloads can be retried',async t=>{
  const {Clip,workers}=setup(t);
  for(const [input,message] of [[new Clip(121),/limit/],[new Clip(1,0),/no-speech/],[new Clip(1,NaN),/audio/]]){
    await assert.rejects(recognizeSpeech(input,'ar-SA'),message);
  }
  assert.equal(workers.length,0);
  for(const code of ['download','engine','no-speech']){
    const task=recognizeSpeech(new Clip(),'en-GB');
    await new Promise(resolve=>setImmediate(resolve));
    const worker=workers.at(-1);
    worker.onmessage({data:{type:'error',error:code}});
    await assert.rejects(task,new RegExp(code));assert.ok(worker.terminated);
  }
});
test('long Arabic audio splits only at sustained quiet gaps and keeps exact offsets',async()=>{
  const {speechRanges}=await import('../public/transcription-worker.js');
  const rate=16000,samples=new Float32Array(25*rate).fill(.1);
  assert.deepEqual(speechRanges(samples,'ar'),[[0,samples.length]]);
  samples.fill(0,rate*4,rate*4.1);
  samples.fill(0,rate*9,rate*10);
  samples.fill(0,rate*18,rate*19);
  assert.deepEqual(speechRanges(samples,'ar'),[[0,rate*9.5],[rate*9.5,rate*18.5],[rate*18.5,samples.length]]);
  assert.deepEqual(speechRanges(samples,'en'),[[0,samples.length]]);
});
test('silent edges keep their source offset and short phoneme padding',async()=>{
  const {speechRanges}=await import('../public/transcription-worker.js');
  const rate=16000,samples=new Float32Array(rate*10);
  samples.fill(.2,rate*3,rate*8);
  assert.deepEqual(speechRanges(samples,'ar'),[[rate*3-2560,rate*8+2560]]);
  assert.deepEqual(speechRanges(samples,'en'),[[rate*3-2560,rate*8+2560]]);
});
test('no model starts when another tab already owns the speech lock',async t=>{
  const {Clip,workers}=setup(t);
  const old=Object.getOwnPropertyDescriptor(navigator,'locks');
  t.after(()=>{if(old)Object.defineProperty(navigator,'locks',old);else delete navigator.locks});
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(name,opts,callback)=>{
    assert.equal(name,'lord-speech-model');assert.ok(opts.ifAvailable);return callback(null);
  }}});
  await assert.rejects(recognizeSpeech(new Clip(),'en-US'),/busy/);
  assert.equal(workers.length,0);
});
test('video worklet keeps both stereo channels while inactive and live Talk stay mono or silent',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {runInNewContext}=await import('node:vm');
  const source=await readFile(new URL('../public/voice-pcm.js',import.meta.url),'utf8');
  const writes=[];
  let Processor;
  runInNewContext(source,{
    AudioWorkletProcessor:class{port={postMessage:message=>writes.push(message)}},
    registerProcessor(name,ctor){assert.equal(name,'talk-frames');Processor=ctor}
  });
  const frames=[[new Float32Array(4800).fill(.25),new Float32Array(4800).fill(-.25)]];
  for(const options of [{processorOptions:{videoStereo:true}},{}]){
    const node=new Processor(options);
    node.process(frames);assert.equal(writes.length,0);
    node.port.onmessage({data:true});
    node.process(frames);
    const packet=writes.shift();
    if(options.processorOptions){
      assert.equal(new Int16Array(packet[0])[0],8192);
      assert.equal(new Int16Array(packet[1])[0],-8192);
    }else assert.equal(new Int16Array(packet)[0],8192);
    const tail=[[new Float32Array(160).fill(.125),new Float32Array(160).fill(-.125)]];
    node.process(tail);
    node.port.onmessage({data:'wait'});
    node.process(frames);
    node.port.onmessage({data:true});
    node.process(tail);
    node.port.onmessage({data:'finish'});
    if(options.processorOptions){
      const pair=writes.shift().last;
      assert.equal(new Int16Array(pair[0]).length,320);
      assert.equal(new Int16Array(pair[0])[0],4096);
      assert.equal(new Int16Array(pair[1])[319],-4096);
    }
    assert.equal(writes.length,0);
  }
});

test('stereo cancellation confined to one scene does not erase that scene',async()=>{
  const {mixSpeechChannels}=await import('../public/offline-speech.js');
  const left=new Float32Array(16000).fill(.25);
  const right=new Float32Array(16000).fill(.125);
  right.fill(-.25,3200,6400);
  right.fill(-.25,6400,9600);
  left.fill(.24,6400,9600);
  const copy=right.slice();
  mixSpeechChannels(left,right);
  assert.equal(left[0],.1875);
  assert.equal(left[3500],.25);
  assert.ok(left[6600]>.23);
  assert.equal(left.at(-1),.1875);
  assert.deepEqual(right,copy);
  const all=new Float32Array(500).fill(.2);
  mixSpeechChannels(all,new Float32Array(500).fill(-.25));
  assert.equal(all.at(-1),-.25);
});
