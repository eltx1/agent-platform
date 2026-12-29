import test from 'node:test';
import assert from 'node:assert/strict';
import {audioProfile,analyzeSound,compareFrame,keyframes,trackRecognizer,transcribeTrack,timedCaptions,speechDraft,speechCues,speechExcerpt,frameDialogue,frameCueLinks,settledPresentation} from '../public/video-analysis.js';
import {sampleVideo} from '../public/video-sample.js';
import {refineCuts} from '../public/app-lab.js';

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

test('strong changes get bounded intervals without changing the original sample positions',async()=>{
  const pixel=at=>at<1.5?[255,0,0,255]:at<3?[0,130,0,255]:[0,0,255,255];
  const samples=[1.35,1.8,2.7,3.16].map((at,i,times)=>({
    at,time:at,px:pixel(at),...compareFrame(pixel(at),i?pixel(times[i-1]):undefined)
  }));
  const ranges=await refineCuts(samples,pixel,new AbortController().signal);
  assert.deepEqual(ranges.map(w=>w.sampleSecond),[1.8,3.16]);
  for(const [i,at] of [1.5,3].entries()){
    const {from,to}=ranges[i];
    assert.ok(from<=at&&to>=at&&to-from<=.05);
  }
  assert.deepEqual(samples.map(x=>x.at),[1.35,1.8,2.7,3.16]);
});

test('actual frame times survive a 6 fps decoder rounding seek targets in either direction',async()=>{
  const pixel=index=>index<9?[255,0,0,255]:index<18?[0,130,0,255]:[0,0,255,255];
  for(const round of [Math.round,Math.floor,Math.ceil]){
    for(const mode of ['full','no-duration','no-timestamp']){
      const probe=at=>{
        const index=round(at*6);
        return {px:pixel(index),presentation:mode==='no-timestamp'?null:{
          start:index/6,end:mode==='full'?(index+1)/6:null
        }};
      };
      const samples=[.9,1.35,1.8,2.7,3.16].map((at,i,times)=>{
        const frame=probe(at);
        return {at,time:at,...frame,...compareFrame(frame.px,i?probe(times[i-1]).px:undefined)};
      });
      const ranges=await refineCuts(samples,probe,new AbortController().signal);
      if(mode==='no-timestamp'){assert.deepEqual(ranges,[]);continue}
      assert.deepEqual(ranges.map(w=>w.sampleSecond),[round===Math.ceil?1.35:1.8,3.16]);
      for(const [i,at] of [1.5,3].entries()){
        const {from,to}=ranges[i];
        assert.ok(from<=at&&to>=at);
        if(mode==='full')assert.ok(to-from<=.05);
        else assert.ok(from<=at-1/6&&to-from<.18);
      }
    }
  }
});

test('extra local probes are bounded and avoid reporting a midpoint for ambiguous or unavailable frames',async()=>{
  const pixel=at=>Array(3).fill(Math.floor(at/10)%2*240).concat(255);
  const samples=Array.from({length:24},(_,i)=>({at:i*10,time:i*10,px:pixel(i*10),change:240,rgbChange:240}));
  let count=0;
  const ctl=new AbortController();
  const windows=await refineCuts(samples,at=>{count++;return pixel(at)},ctl.signal);
  assert.equal(windows.length,3);
  assert.equal(count,15);
  for(const probe of [()=>[120,120,120,255],()=>undefined]){
    assert.deepEqual(await refineCuts(samples,probe,ctl.signal),[]);
  }
  await assert.rejects(refineCuts(samples,at=>{ctl.abort();return pixel(at)},ctl.signal),{name:'AbortError'});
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

test('a mismatched clock cannot shift dialogue into the wrong video scene',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'OfflineAudioContext');
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'OfflineAudioContext',descriptor);else delete globalThis.OfflineAudioContext});
  const buffer={duration:2,length:32000,sampleRate:16000,numberOfChannels:1,getChannelData:()=>new Float32Array(32000)};
  globalThis.OfflineAudioContext=class{async decodeAudioData(){return buffer}};
  const signal=new AbortController().signal;
  const short=await analyzeSound(sampleVideo(),2.7,signal);
  assert.equal(short.audio.clock,'audio-track');assert.equal(short.buffer,undefined);
  const good=await analyzeSound(sampleVideo(),2.02,signal);
  assert.equal(good.buffer,buffer);
  await assert.rejects(speechExcerpt(null,good.buffer,0,2.3,signal),/audio/);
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
    connect(sink){
      assert.equal(sink.channelCount,1);
      assert.equal(sink.channelCountMode,'explicit');
    }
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
  // Control the drain period without depending on wall-clock timing.
  t.mock.timers.enable({apis:['setTimeout']});
  let ended,stopCalls=0;
  Source.prototype.start=function(at){assert.equal(at,.2);ended=()=>this.onended()};
  Speech.prototype.stop=function(){stopCalls++;this.onend()};
  const begin=async signal=>{
    const result=transcribeTrack(buffer,'en-US',signal||new AbortController().signal);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(active.interimResults,true);
    return {result};
  };
  const say=(...lines)=>active.onresult({results:lines.map(([transcript,isFinal])=>({0:{transcript},isFinal}))});
  const flushed=await begin();
  say(['one',false]);ended();
  t.mock.timers.tick(1100);
  assert.equal(stopCalls,0);
  say(['one two three',true]);t.mock.timers.tick(100);
  assert.equal(stopCalls,1);
  assert.equal(await flushed.result,'one two three');

  const provisional=await begin();
  say(['one',true],['two',false]);
  say(['one',true],['two three',false]);
  ended();t.mock.timers.tick(1200);
  await assert.rejects(provisional.result,{message:'provisional',draft:'one two three'});

  const silent=await begin();
  active.onaudiostart();
  ended();t.mock.timers.tick(1200);
  await assert.rejects(silent.result,/no-speech/);
  const noTrackData=await begin();
  ended();t.mock.timers.tick(1200);
  await assert.rejects(noTrackData.result,/audio-capture/);
  const retracted=await begin();
  say(['uncertain words',false]);say();
  ended();t.mock.timers.tick(1200);
  await assert.rejects(retracted.result,{message:'provisional',draft:'uncertain words'});
  const early=await begin();
  active.onend();
  await assert.rejects(early.result,/early-end/);
  const blocked=await begin();
  say(['never show this',false]);active.onerror({error:'not-allowed'});
  await assert.rejects(blocked.result,e=>e.message==='not-allowed'&&!e.draft);
  const cancelled=new AbortController(),draining=await begin(cancelled.signal);
  say(['cancelled',false]);ended();cancelled.abort();
  await assert.rejects(draining.result,e=>e.message==='transcription'&&!e.draft);
  t.mock.timers.tick(17000);
  assert.equal(stopCalls,5);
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

test('on-device drafts shift cue times to the original video and preserve words when alignment fails',()=>{
  const full={text:'أهلا بك',segments:[{start:0,end:.5,text:'أهلا'},{start:.7,end:1.12,text:'بك'}]};
  const draft=speechDraft(full,123,124.1);
  assert.equal(draft.timed,true);
  assert.equal(draft.content,'[123–123.5s] أهلا\n[123.7–124.1s] بك');
  assert.deepEqual(speechCues(draft.content,140),[
    {start:123,end:123.5,text:'أهلا'},{start:123.7,end:124.1,text:'بك'}
  ]);
  for(const segments of [[],[full.segments[1]],full.segments.slice().reverse(),
    [{start:-1,end:1,text:full.text}],[{start:0,end:null,text:full.text}],null]){
    const coarse=speechDraft({...full,segments},123,124.1);
    assert.deepEqual(coarse,{content:'[~123–124.1s] أهلا بك',timed:false});
    assert.deepEqual(speechCues(coarse.content,140),[]);
  }
  assert.deepEqual(speechCues('[1–1s] zero\n[10–12s] beyond clip\n[1-2s] caption',8),[{start:1,end:2,text:'caption'}]);
  assert.throws(()=>speechDraft({text:'  '},0,5),/no-speech/);
  assert.throws(()=>speechDraft({text:'x'.repeat(10000)},0,1),/long/);
  assert.throws(()=>speechDraft(full,0,121),/limit/);
});

test('reviewed dialogue maps to decoded frame times, including Arabic cue digits, overlaps and seek mismatches',()=>{
  const cues=speechCues('[٠٫٥–١٫٨ث] سعره ٢٥\n[۱٫۲–۲ث] كلمة\n[~1–2s] estimate\n[2-3s] next',3);
  assert.deepEqual(cues,[
    {start:.5,end:1.8,text:'سعره ٢٥'},
    {start:1.2,end:2,text:'كلمة'},
    {start:2,end:3,text:'next'}
  ]);
  const frame={time:1.8,presentation:{start:1.65,end:1.79}};
  assert.deepEqual(frameDialogue(frame,cues),{at:1.65,estimated:false,active:cues.slice(0,2)});
  assert.deepEqual(frameDialogue({time:1.8},cues),{at:1.8,estimated:true,active:[cues[1]]});
  assert.deepEqual(frameDialogue({time:2,presentation:{start:1.99,end:2.1}},cues),
    {at:2,estimated:false,active:[cues[2]]});
  const links=frameCueLinks([frame,{time:2.5}],cues);
  assert.deepEqual(links[0],{sampleSecond:1.8,atSecond:1.65,estimated:false,cueRangesSeconds:[[.5,1.8],[1.2,2]]});
  assert.deepEqual(links[1].cueRangesSeconds,[[2,3]]);
  assert.deepEqual(frameCueLinks([frame],[]),[]);
  const many=frameCueLinks(Array(5).fill(frame),Array(8).fill(cues[0]));
  assert.equal(many.length,3);
  assert.equal(many[0].cueRangesSeconds.length,4);
  assert.equal(many[0].additionalRanges,4);
  assert.ok(!JSON.stringify(many).includes('سعره'));
});

test('audio excerpt reads only the requested samples and cancels before touching the media',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'AudioBuffer');
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'AudioBuffer',descriptor);else delete globalThis.AudioBuffer});
  globalThis.AudioBuffer=class{
    constructor({numberOfChannels,length,sampleRate}){
      this.length=length;this.sampleRate=sampleRate;this.numberOfChannels=numberOfChannels;
      this.channels=Array.from({length:numberOfChannels},()=>new Float32Array(length));
    }
    copyToChannel(source,i){this.channels[i].set(source)}
    getChannelData(i){return this.channels[i]}
  };
  const file={arrayBuffer(){assert.fail('attempted to read the raw clip')}};
  const source=new AudioBuffer({numberOfChannels:2,length:20,sampleRate:10});
  source.copyToChannel([1,2,3,4,5,6,7,8],0);source.copyToChannel([1,3,5,7,9,11,13,15],1);
  const signal=new AbortController().signal;
  const slice=await speechExcerpt(file,source,.3,.7,signal);
  assert.equal(slice.length,4);
  assert.deepEqual([...slice.getChannelData(0)],[4,5,6,7]);
  assert.deepEqual([...slice.getChannelData(1)],[7,9,11,13]);
  assert.equal(await speechExcerpt(file,source,0,2,signal),source);
  await assert.rejects(speechExcerpt(file,null,0,12,AbortSignal.abort()),{name:'AbortError'});
  for(const [a,b] of [[-1,4],[0,0],[5,4],[0,121],[NaN,1]])
    await assert.rejects(speechExcerpt(file,null,a,b,signal),/limit/);
});

test('rapid reverse seeks wait briefly for a fresh timestamp and close all stale frames',async t=>{
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'VideoFrame');
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'VideoFrame',descriptor);else delete globalThis.VideoFrame});
  const timestamps=[4,1.5,4,4,4];
  let closed=0;
  globalThis.VideoFrame=class{
    timestamp=timestamps.shift()*1e6;
    duration=166667;
    close(){closed++}
  };
  const signal=new AbortController().signal;
  const video={duration:4.5,currentTime:1.57};
  assert.deepEqual(await settledPresentation(video,signal),{start:1.5,end:1.666667});
  assert.equal(closed,2);
  assert.equal(await settledPresentation(video,signal),null);
  assert.equal(closed,5);
  await assert.rejects(settledPresentation(video,AbortSignal.abort()),{name:'AbortError'});
});
