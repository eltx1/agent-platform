import test from 'node:test';
import assert from 'node:assert/strict';
import {audioProfile,analyzeSound,compareFrame,keyframes,trackRecognizer,transcribeTrack,timedCaptions} from '../public/video-analysis.js';
import {sampleVideo} from '../public/video-sample.js';

test('RGB detects scene changes with near-identical luma, keyframes remain chronological and bounded',()=>{
  const red=[255,0,0,255],green=[0,130,0,255],blue=[0,0,255,255];
  const metrics=compareFrame(green,red);
  assert.equal(metrics.change,0);
  assert.ok(metrics.rgbChange>120);
  const colors=[red,red,red,green,green,green,blue,blue,blue];
  const frames=colors.map((c,i)=>compareFrame(c,colors[i-1]));
  assert.deepEqual(keyframes(frames),[0,3,6]);
  assert.deepEqual(keyframes(frames.map(()=>frames[0])),[0,4,8]);
});

test('quiet intervals, dBFS and peaks use all channels even for out-of-phase stereo',()=>{
  const left=new Float32Array(2000);
  left.fill(.5,400,1400);
  const channels=[left,left.map(x=>-x)];
  const result=audioProfile({numberOfChannels:2,length:left.length,sampleRate:1000,getChannelData:i=>channels[i]});
  assert.deepEqual(result.quietSeconds,[[0,.4],[1.4,2]]);
  assert.equal(result.quietCount,2);
  assert.equal(result.peakDBFS,-6.02);
  assert.equal(result.peakSecond,.4);
  assert.equal(result.rmsDBFS,-9.03);
  assert.equal(result.seconds,2);
  const silence=audioProfile({numberOfChannels:1,length:1000,sampleRate:1000,getChannelData:()=>new Float32Array(1000)});
  assert.deepEqual(silence.quietSeconds,[[0,1]]);
  assert.ok(Number.isFinite(silence.rmsDBFS));
  assert.equal(silence.peakSecond,null);
});

test('audio limits and cancellation skip decoding, sample is a small local WebM',async()=>{
  const clip=sampleVideo(),signal=new AbortController().signal;
  assert.equal(clip.type,'video/webm');
  assert.ok(clip.size<20000);
  assert.deepEqual([...new Uint8Array(await clip.slice(0,4).arrayBuffer())],[26,69,223,163]);
  for(const [size,seconds] of [[2,121],[33*1024*1024,45]]){
    let called=false;
    const result=await analyzeSound({size,arrayBuffer(){called=true}},seconds,signal);
    assert.equal(result.audio.state,'size-limit');
    assert.equal(called,false);
  }
  await assert.rejects(analyzeSound(clip,1,AbortSignal.abort()),{name:'AbortError'});
});

test('no fallback to browsers that can ignore the audio-track argument',async()=>{
  assert.equal(trackRecognizer(),undefined);
  await assert.rejects(transcribeTrack({},'ar-EG',new AbortController().signal),/unsupported/);
});

test('speech strictly uses a local clip track, respects unsupported platforms and cleans up on abort',async t=>{
  const globals=['navigator','window','AudioContext'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
  t.after(()=>{
    for(const [k,d] of globals)if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];
  });
  const agent={userAgent:'Chrome/160.0 Android Mobile'};
  Object.defineProperty(globalThis,'navigator',{value:agent,configurable:true});
  const events=[],track={kind:'audio',readyState:'live',stop:()=>events.push('stopped')};
  let availability='downloadable',active;
  class Speech {
    static async available(config){
      events.push(config);
      return availability;
    }
    static install(){throw Error('unexpected download')}
    set processLocally(x){this.local=x}
    get processLocally(){return this.local}
    start(input){
      events.push(input,this.processLocally);
      active=this;
      this.onstart();
    }
    stop(){
      this.onresult({results:[{isFinal:true,0:{transcript:'test words'}}]});
      this.onend();
    }
    abort(){events.push('abort')}
  }
  class Source {
    connect(){}
    start(){events.push('play');if(!active.keep)queueMicrotask(()=>this.onended())}
    stop(){}
  }
  class Context {
    createMediaStreamDestination(){return {stream:{getAudioTracks:()=>[track]}}}
    createBufferSource(){return new Source()}
    async close(){events.push('close')}
  }
  globalThis.window={AudioContext:Context,SpeechRecognition:Speech};
  globalThis.AudioContext=Context;
  const buffer={sampleRate:16000,duration:1},ctrl=new AbortController();
  assert.equal(trackRecognizer(),undefined);
  agent.userAgent='Chrome/130.0';
  assert.equal(trackRecognizer(),undefined);
  agent.userAgent='Chrome/158.0';
  await assert.rejects(transcribeTrack(buffer,'ar-EG',ctrl.signal),/downloadable/);
  assert.deepEqual(events,[{langs:['ar-EG'],processLocally:true},'close']);
  availability='available';events.length=0;
  assert.equal(await transcribeTrack(buffer,'ar-EG',ctrl.signal),'test words');
  assert.deepEqual(events,[{langs:['ar-EG'],processLocally:true},track,true,'play','abort','stopped','close']);
  Speech.prototype.keep=true;
  const running=transcribeTrack(buffer,'en-US',ctrl.signal);
  await new Promise(resolve=>setImmediate(resolve));
  ctrl.abort();
  await assert.rejects(running,/transcription/);
  assert.deepEqual(events.slice(-3),['abort','stopped','close']);
  const pending=new AbortController();
  Speech.available=()=>new Promise(()=>{});
  events.length=0;
  const waiting=transcribeTrack(buffer,'ar-EG',pending.signal);
  pending.abort();
  await assert.rejects(waiting,/transcription/);
  assert.deepEqual(events,['close']);
});

test('Arabic SRT and WebVTT yield reviewed second ranges with cue metadata stripped',async()=>{
  const srt=new File(['\ufeff1\r\n00:00:00,250 --> 00:00:01,200\r\n<b>أهلا</b>\r\nبكم\r\n\r\n2\r\n00:00:02,010 --> 00:00:03,000\r\nTwo'],'x.srt');
  assert.equal(await timedCaptions(srt,4),'[0.25–1.2s] أهلا بكم\n[2.01–3s] Two');
  const vtt=new File(['WEBVTT\n\nNOTE not part of dialogue\n\nA\n00:02.100 --> 01:01.400 align:start\n<v speaker>Hello!'],'x.vtt');
  assert.equal(await timedCaptions(vtt,62),'[2.1–61.4s] Hello!');
});
test('corrupt, oversized, misordered, missing and out-of-clip captions cannot be silently staged',async()=>{
  const cue='00:01.000 --> 00:02.900\nFirst';
  for(const data of ['',Uint8Array.of(255),cue+'\u0000','x'.repeat(24001),cue+'\n\n00:00.100 --> 00:00.200\nOlder',
    cue+'\nSecond\n'+cue,'00:00.000 --> 00:00.000\nEmpty','00:00.000 --> 00:03.900\nToo late'])
    await assert.rejects(timedCaptions(new File([data],'captions.srt'),3),/video_captions/);
});
