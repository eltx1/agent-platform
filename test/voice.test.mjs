import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {canDictate,phraseScore,playbackHint,serverSpeaker,speechDevice,speechKey,stopTalking,voiceChoices} from '../public/voice.js';
import {spokenIntent} from '../public/task-space.js';

test('speech controls handle accent spellings without acting on embedded instructions',()=>{
  for(const text of ['وَصَلْتي لِفِين دلوقتي؟','لو سمحتي، احنا فين دلوقتي','يَا لورد إيه آخر أخبار المهمة النهارده؟',
    'وصلنا لفين في المهمة؟','وش آخر أخبار المهمة اليوم','شو آخر أخبار المهمة اليوم','لوين وصلت بالمهمة؟',
    'بعد إذنك، إحنا وصلنا لفين لحد دلوقتي؟','ممكن تطمنيني على الشغل؟','إحنا عملنا إيه لحد دلوقتي؟','إيه اللي خلص من المهمة؟',
    'وين وصلنا الحين؟','المهمة أخبارها إيه','شو صار بالمهمة؟','يا لورد، وين وصل الشغل؟','وصلنا لوين هلا؟',
    'How’s the task going?', 'How far did you get please?'])assert.equal(spokenIntent(text),'status',text);
  for(const text of ['اسْتَهْلَكْتِ كام توكن؟','استخدمنا كام توكنز','استهلكت كم توكن','صرفنا قد إيه؟',
    'كام توكن اتصرف؟','كم توكن استخدمنا؟','قديش استهلكنا؟','استهلاك المهمة كام؟','المهمة أخدت كام توكن؟',
    'كام توكن استهلكنا لحد دلوقتي','Token usage','How many tokens have we used?'])assert.equal(spokenIntent(text),'usage',text);
  for(const text of ['خلصتي إيه واطلبي استرداد','اقفلي المهمة','وقف المهمة دلوقتي','وقف الصوت وامسح المهمة',
    'Stop the task','Do not stop listening','Approve now','How many tokens do I have left?','افتح آخر ملف',
    'لو سمحتي اقفلي المايك وابعتي الرد','ممكن تشوفي وصلتي لفين وتكملي؟','استهلاك المهمة كام وكم باقي؟','قديش ضل معي؟']){
    assert.equal(spokenIntent(text),'direction',text);
    assert.equal(stopTalking(text,true),false,text);
  }
  for(const text of ['أوقفي الصوت!','يا لورد، اقفلي المكالمة','بعد إذنك، سكّري المايك','اطفي الصوت يا لورد','اقفل الميكروفون من فضلك','وقفي المايكروفون','stop listening','End the call.'])assert.ok(stopTalking(text),text);
  for(const text of ['وقف','بس كدة','كفاية كده','خلاص كده','Stop.']){
    assert.ok(stopTalking(text,true),text);
    assert.equal(stopTalking(text),false,text);
  }
});
test('one-shot microphone capture is separate from the native speech bridges',()=>{
  const web={MediaRecorder:class{},navigator:{mediaDevices:{getUserMedia(){throw Error('do not record')}}}};
  assert.equal(canDictate(web),true);
  assert.equal(canDictate({...web,LordSpeech:{}}),false);
  assert.equal(canDictate({...web,webkit:{messageHandlers:{LordSpeech:{}}}}),false);
  assert.equal(canDictate({...web,navigator:{...web.navigator,userAgent:'AgentPlatformIOS/1'}}),false);
  assert.equal(canDictate({navigator:web.navigator}),false);
});
test('one-phrase word error rate counts omitted, inserted and substituted words',()=>{
  assert.equal(speechKey('١٥ و ۲۳'),'15 و 23');
  assert.equal(speechKey('إيه، آخِر أخبـار ١٥ ؟'),'ايه اخر اخبار 15');
  assert.deepEqual(phraseScore('إيه آخر أخبار المهمة النهارده','ايه اخِر اخبار المهمة النهارده؟'),{errors:0,words:5});
  assert.deepEqual(phraseScore('إيه آخر أخبار المهمة النهارده','ايه اخبار الشغل النهارده'),{errors:2,words:5});
  assert.deepEqual(phraseScore('one two','one two three four five'),{errors:3,words:2});
  assert.deepEqual(phraseScore('one two',''),{errors:2,words:2});
  assert.throws(()=>phraseScore('','heard'));
  assert.throws(()=>phraseScore('test','heard '.repeat(1100)));
});
test('voice language choices match both wrappers and stay compatible with prior builds',()=>{
  const all=['ar-EG','ar-SA','ar-AE','ar-JO','en-US','en-GB'];
  const codes=c=>voiceChoices(c).map(x=>x[0]);
  assert.deepEqual(codes({}),all);
  for(const native of [{LordSpeech:{}},{webkit:{messageHandlers:{LordSpeech:{}}}}]){
    assert.deepEqual(codes(native),['ar-EG','en-US']);
    assert.deepEqual(codes({...native,navigator:{userAgent:'client LordVoice/2 extra'}}),all);
    assert.deepEqual(codes({...native,navigator:{userAgent:'client LordVoice/3'}}),all);
    assert.deepEqual(codes({...native,navigator:{userAgent:'client LordVoice/1'}}),['ar-EG','en-US']);
  }
  const android=readFileSync('mobile/android/app/src/main/java/net/lordai/mobile/VoiceSession.java','utf8');
  const ios=readFileSync('mobile/ios/Workspace/VoiceSession.swift','utf8');
  const regex=new RegExp('^('+android.match(/language\.matches\("([^"]+)"/)[1]+')$');
  for(const tag of all){assert.match(tag,regex);assert.ok(ios.includes('"'+tag+'"'))}
  assert.doesNotMatch('fr-FR',regex);
});
test('interim mobile results never commit, stale stop and final cannot affect another device owner',async t=>{
  t.after(()=>delete globalThis.window);
  const packets=[];
  const bridge={postMessage:msg=>packets.push(JSON.parse(msg))};
  globalThis.window={LordSpeech:bridge};
  const first=speechDevice(),second=speechDevice(),captions=[];
  const early=first.perform('listen','ar-EG','',line=>captions.push(line));
  const stale=bridge.onmessage,id=packets[0].id;
  const emit=(fn,event,value,id)=>fn({data:JSON.stringify({event,id,text:value})});
  assert.equal(packets[0].partial,'yes');
  emit(stale,'interim','وصلت',id);
  emit(stale,'interim','ت'.repeat(2001),id);
  assert.deepEqual(captions,['وصلت']);
  const fresh=second.perform('listen','ar-JO');
  await assert.rejects(early,/stopped/);
  const active=packets.at(-1);
  assert.equal(active.lang,'ar-JO');
  emit(stale,'done','stale',id);emit(bridge.onmessage,'done','late',id);
  first.stop();
  assert.equal(packets.at(-1),active);
  emit(bridge.onmessage,'done','شو الأخبار',active.id);
  assert.equal(await fresh,'شو الأخبار');
  assert.equal(bridge.onmessage,null);
  assert.deepEqual(packets.map(x=>x.action),['listen','stop','listen','stop']);
});
test('browser recognition waits for all segments to finalize and ignores late results',async t=>{
  t.after(()=>delete globalThis.window);
  let recognition;
  class FakeMic{
    start(){recognition=this}
    abort(){this.aborted=true}
  }
  globalThis.window={SpeechRecognition:FakeMic};
  const device=speechDevice(),drafts=[];
  const listening=device.perform('listen','ar-EG','',text=>drafts.push(text));
  const notify=recognition.onresult;
  const result=(transcript,isFinal)=>({0:{transcript},isFinal});
  assert.equal(recognition.lang,'ar-EG');
  notify({results:[result(' خدمة ',false),result(' العملاء',true)]});
  assert.deepEqual(drafts,['خدمة العملاء']);
  assert.equal(recognition.aborted,undefined);
  notify({results:[result('مركز خدمة ',true),result(' العملاء',true)]});
  assert.equal(await listening,'مركز خدمة العملاء');
  assert.ok(recognition.aborted);
  notify({results:[result('قديم',false)]});
  assert.deepEqual(drafts,['خدمة العملاء']);
});

function webPlayback(t){
  t.after(()=>delete globalThis.window);
  t.mock.timers.enable({apis:['setTimeout']});
  const synth=new EventTarget(),spoken=[];
  let voices=[];
  synth.getVoices=()=>voices;
  synth.speak=line=>spoken.push(line);
  synth.cancel=()=>{};
  globalThis.window={speechSynthesis:synth,SpeechSynthesisUtterance:class{}};
  return {spoken,device:speechDevice(),load(...langs){
    voices=langs.map(lang=>({lang}));
    synth.dispatchEvent(new Event('voiceschanged'));
  }};
}
test('browser playback waits for the requested language and speaks once despite delayed voice changes',async t=>{
  const {device,spoken,load}=webPlayback(t);
  const pending=device.perform('speak','ar-EG','مرحبا');
  load('en-US');
  assert.equal(spoken.length,0);
  load('en-US','ar-SA','ar_EG');
  load('ar-EG');
  t.mock.timers.tick(1200);
  assert.equal(spoken.length,1);
  assert.equal(spoken[0].voice.lang,'ar_EG');
  spoken[0].onend();
  await pending;
  load('en-US','ar-SA');
  const fallback=device.perform('speak','ar-EG','مرحبا');
  assert.equal(spoken[1].voice.lang,'ar-SA');
  spoken[1].onerror({error:'not-allowed'});
  await assert.rejects(fallback,/tts_blocked/);
});
test('stopping cancels delayed browser playback and missing voices provide localized guidance',async t=>{
  const {device,spoken,load}=webPlayback(t);
  const pending=device.perform('speak','ar-EG','مرحبا');
  device.stop();
  load('ar-EG');
  t.mock.timers.tick(1200);
  await assert.rejects(pending,/stopped/);
  for(const code of ['tts_language','tts_empty']){
    const missing=device.perform('speak','en-GB','Hi');
    t.mock.timers.tick(1200);
    await assert.rejects(missing,new RegExp(code));
    assert.match(playbackHint(code,(ar,en)=>en),/voice/i);
    assert.match(playbackHint(code,ar=>ar),/إعدادات/);
    load();
  }
  assert.equal(spoken.length,0);
});

test('opt-in Arabic playback is scoped to its owner, interrupts, and discards late WAV bytes',async t=>{
  const previous=globalThis.window;
  t.after(()=>{globalThis.window=previous});
  let played=0,closed=0,stopped=0,src,live=true;
  globalThis.window={AudioContext:class{
    state='running';
    async resume(){}
    async close(){closed++}
    async decodeAudioData(b){assert.equal(b.byteLength,4);return {}}
    createBufferSource(){return src={start(){played++},stop(){stopped++},connect(){},disconnect(){}}}
  }};
  const calls=[];
  let finish;
  const request=async(path,data,signal)=>{
    assert.equal(path,'/api/lord');
    assert.equal(data.expectedHandle,'tester');
    assert.equal(data.body.length,1800);
    assert.equal(data.language,'ar');
    calls.push(signal);
    if(calls.length===3)await new Promise(r=>{finish=r});
    return {base64:'UklGRg=='};
  };
  const speaker=serverSpeaker(request,()=>live,'tester');
  const say=()=>speaker.play('صوت'.repeat(700));
  const tick=()=>new Promise(r=>setImmediate(r));
  const first=say();await tick();src.onended();await first;
  const second=say();await tick();speaker.stop();await assert.rejects(second,/stopped/);
  assert.equal(stopped,1);
  const last=say();await tick();live=false;speaker.close();speaker.close();finish();
  await assert.rejects(last,/stopped/);
  assert.equal(played,2);assert.equal(closed,1);assert.ok(calls[2].aborted);
  await assert.rejects(say(),/stopped/);
});

import {samplePhrases,voiceMeasurements,voiceDeviceCapabilities,voiceChecklist} from '../public/voice.js';

test('Egyptian speech diagnostics count measured words and completed prompts only, and export no transcript or device identifiers',()=>{
  const phrases=samplePhrases('ar-EG');
  assert.ok(phrases.length>=4);
  const measurements=voiceMeasurements('ar-EG',{LordSpeech:{},navigator:{userAgent:'PRIVATE'}});
  assert.equal(measurements.report(),undefined);
  measurements.note({action:'listen',index:0,elapsed:1100,error:'PRIVATE'});
  const failed=measurements.report();
  assert.equal(failed.phrasesTested,0);
  assert.equal(failed.wordErrorPercent,undefined);
  assert.equal(failed.checks[0].lastError,'error');
  assert.equal(failed.checks[0].channel,'android-bridge');
  measurements.note({action:'listen',index:0,elapsed:940,heard:phrases[0]+' PRIVATE'});
  measurements.note({action:'listen',index:0,elapsed:900,heard:phrases[0]});
  measurements.note({action:'listen',index:2,elapsed:950,heard:phrases[2].replace('٣','3')});
  measurements.note({action:'speak',index:1,elapsed:430,server:true});
  const report=measurements.report();
  assert.equal(report.phrasesTested,2);
  assert.equal(report.errors,1);
  assert.equal(report.wordErrorPercent,Math.round(100/report.words));
  assert.equal(report.checks[0].attempts,3);
  assert.equal(report.checks[0].successes,2);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE|الاجتماع|النهارده/);
  assert.throws(()=>measurements.note({action:'listen',index:2,server:true,elapsed:1}));
  const speaker=voiceMeasurements('ar-EG',{});
  speaker.note({action:'speak',index:1,elapsed:503,playbackLocale:'ar-SA'});
  assert.equal(speaker.report().checks[0].playbackLocale,'ar-SA');
  assert.equal(speaker.report().wordErrorPercent,undefined);
  assert.equal(voiceMeasurements('en-US',{webkit:{messageHandlers:{LordSpeech:{}}}}).report(),undefined);
});

test('speech diagnostics inspect capabilities without accessing microphones or contacting native bridges',()=>{
  let touched=0;
  const bridge={postMessage(){touched++}};
  const client={isSecureContext:true,webkit:{messageHandlers:{LordSpeech:bridge}},
    navigator:{userAgent:'secret',mediaDevices:{getUserMedia(){touched++}}}};
  assert.deepEqual(voiceDeviceCapabilities(client),{route:'ios-bridge',secureOrigin:true,recognitionApi:true,playbackApi:true});
  assert.equal(voiceDeviceCapabilities({LordSpeech:bridge}).route,'android-bridge');
  assert.equal(voiceDeviceCapabilities({LordSpeech:{}}).recognitionApi,false);
  assert.deepEqual(voiceDeviceCapabilities({webkitSpeechRecognition:function(){touched++}}),
    {route:'browser',secureOrigin:false,recognitionApi:true,playbackApi:false});
  assert.equal(touched,0);
});

test('listener feedback applies only to the latest completed playback on that route and never accepts free text',()=>{
  const meter=voiceMeasurements('ar-EG',{});
  assert.equal(meter.ratePlayback(0,false,'clear'),false);
  meter.note({action:'speak',index:0,elapsed:250,playbackLocale:'ar-EG'});
  assert.equal(meter.ratePlayback(0,false,'secret'),false);
  assert.equal(meter.ratePlayback(0,true,'clear'),false);
  assert.equal(meter.ratePlayback(0,false,'silent'),true);
  const report=meter.report();
  assert.equal(report.version,2);
  assert.equal(report.checks[0].successes,1);
  assert.equal(report.checks[0].listenerFeedback,'silent');
  meter.note({action:'speak',index:0,elapsed:350,error:'tts_empty'});
  assert.equal(meter.ratePlayback(0,false,'clear'),false);
  assert.equal(meter.report().checks[0].playbackLocale,undefined);
  assert.equal(meter.report().checks[0].listenerFeedback,undefined);
  meter.note({action:'speak',index:0,elapsed:200});
  assert.equal(meter.report().checks[0].lastError,undefined);
  assert.equal(meter.report().checks[0].attempts,3);
  assert.equal(meter.report().checks[0].successes,2);
});


test('Egyptian checklist separates server and local listening feedback, locale fallback and latest failures',()=>{
  const meter=voiceMeasurements('ar-EG',{}),phrases=samplePhrases('ar-EG');
  const report=server=>voiceChecklist(meter.report(),server);
  meter.note({action:'listen',index:0,heard:phrases[0],elapsed:100});
  meter.note({action:'speak',server:true,index:0,elapsed:100});
  meter.ratePlayback(0,true,'clear');
  assert.equal(report(true).clear,1);
  assert.equal(report(false).clear,0);
  assert.deepEqual(report(false).todo[0],{index:0,action:'speak'});
  meter.note({action:'speak',index:0,elapsed:100,playbackLocale:'ar-SA'});
  assert.equal(report().otherLocale,1);
  assert.equal(report(true).otherLocale,0);
  assert.deepEqual(report().todo[0],{index:0,action:'rate'});
  meter.ratePlayback(0,false,'silent');
  assert.equal(report().unclear,1);
  assert.equal(report().clear,0);
  for(const [index,heard] of phrases.entries()){
    meter.note({action:'listen',index,heard,elapsed:100});
    meter.note({action:'speak',index,elapsed:100,playbackLocale:'ar_EG'});
    meter.ratePlayback(index,false,'clear');
  }
  assert.deepEqual(report(),{heard:phrases.length,clear:phrases.length,unrated:0,unclear:0,otherLocale:0,todo:[]});
  meter.note({action:'listen',index:1,error:'silence',elapsed:1500});
  assert.deepEqual(report().todo,[{index:1,action:'listen'}]);
  assert.equal(report().heard,phrases.length-1);
  assert.equal(report().clear,phrases.length);
});

import {monitorPlayback,speechFeedbackMetrics} from '../public/voice.js';

test('Egyptian name and number mismatches require review without retaining words or sharing field checks',()=>{
  const meter=voiceMeasurements('ar-EG',{}),phrases=samplePhrases('ar-EG');
  assert.equal(phrases.length,4);
  const trial=heard=>meter.note({action:'listen',index:3,elapsed:500,heard});
  const mismatch=trial('مريم حسين دفعت الفاتورة رقم ٤٧٢');
  assert.equal(mismatch.nameMatched,false);
  assert.equal(mismatch.numberMatched,false);
  const todo=()=>voiceChecklist(meter.report()).todo.some(t=>t.index===3&&t.action==='listen');
  assert.ok(todo());
  for(const value of ['','٤٢','٠٤٢٧','٤٢٧ و٤','أربعمية سبعة وعشرين']){
    const check=trial('مريم حسن دفعت الفاتورة رقم '+value);
    assert.ok(check.nameMatched);
    assert.equal(check.numberMatched,false);
    assert.ok(todo());
  }
  meter.note({action:'listen',index:3,elapsed:150,error:'denied'});
  assert.equal(meter.report().checks[0].numberMatched,undefined);
  assert.ok(todo());
  for(const value of ['٤٢٧','427','۴۲۷']){
    const check=trial('مَرْيَم حَسَن دفعت الفاتورة رقم '+value);
    assert.ok(check.nameMatched&&check.numberMatched);
    assert.equal(todo(),false);
  }
  const report=meter.report(),feedback=speechFeedbackMetrics(report,{});
  assert.doesNotMatch(JSON.stringify(report),/مريم|حسين|٤٢٧|۴۲۷/);
  assert.doesNotMatch(JSON.stringify(feedback),/Matched|مريم|حسين|٤٢٧/);
});

test('native speaker locale is optional, scoped to a successful utterance and limited to a language tag',async t=>{
  t.after(()=>delete globalThis.window);
  const tags=[];
  for(const route of ['ios','android']){
    for(const locale of ['ar-SA',undefined,'ar-EG/PRIVATE']){
      const response={event:'done',text:'',playbackLocale:locale};
      const bridge={postMessage(raw){
        const packet=typeof raw==='string'?JSON.parse(raw):raw;
        if(packet.action==='stop')return;
        if(route==='ios')return Promise.resolve(response);
        this.onmessage({data:JSON.stringify({...response,id:packet.id})});
      }};
      const client=globalThis.window=route==='ios'?{webkit:{messageHandlers:{LordSpeech:bridge}}}:{LordSpeech:bridge};
      const meter=voiceMeasurements('ar-EG',client);
      let reported;
      await speechDevice().perform('speak','ar-EG','مثال',undefined,value=>{tags.push(value);reported=value});
      meter.note({action:'speak',index:0,elapsed:50,playbackLocale:reported});
      assert.equal(voiceChecklist(meter.report()).otherLocale,locale==='ar-SA'?1:0);
    }
  }
  assert.deepEqual(tags,['ar-SA','ar-SA']);
});

test('a revoked playback microphone releases the monitor, ignores late frames and requires an explicit retry',async()=>{
  let node,closed=0,live=true,stops=0,attempts=0;
  const track=new EventTarget(),lost=[],sent=[],s={playing:true,turn:3};
  track.stop=()=>{stops++};
  const client={
    AudioContext:class {
      sampleRate=24000;audioWorklet={async addModule(){}};
      async resume(){}
      createMediaStreamSource(){return {connect(){}}}
      async close(){this.state='closed';closed++}
    },
    AudioWorkletNode:class {
      constructor(){node=this}
      port={postMessage(){}};
      disconnect(){}
    },
    navigator:{mediaDevices:{async getUserMedia(){attempts++;return {getTracks:()=>[track],getAudioTracks:()=>[track]}}}}
  };
  const begin=()=>monitorPlayback(s,()=>live,(data,turn)=>sent.push(turn),e=>{lost.push(e.message);live=false;s.release()},client);
  await begin();
  assert.equal(track.enabled,false);
  s.gate(true);
  assert.equal(track.enabled,true);
  const late=node.port.onmessage;
  await late({data:new ArrayBuffer(12)});
  track.dispatchEvent(new Event('ended'));
  track.dispatchEvent(new Event('ended'));
  assert.equal(node.port.onmessage,null);
  assert.equal(s.gate,null);
  assert.equal(closed,1);
  assert.equal(stops,1);
  assert.equal(attempts,1);
  assert.deepEqual(lost,['capture_lost']);
  await late({data:new ArrayBuffer(12)});
  assert.deepEqual(sent,[3]);
  live=true;
  client.navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('','NotAllowedError')};
  await assert.rejects(begin(),/denied/);
  assert.equal(closed,2);
});
