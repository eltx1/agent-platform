// Preferences are scoped to the current UI. No device fingerprint, audio,
// transcript or quality observations are kept between visits.
const speechLocales=[
  ['ar-EG','العربية · مصر','إيه آخر أخبار المهمة النهارده'],
  ['ar-SA','العربية · السعودية','وش آخر أخبار المهمة اليوم'],
  ['ar-AE','العربية · الإمارات','شو آخر أخبار المهمة اليوم'],
  ['ar-JO','العربية · الأردن','لوين وصلت بالمهمة لهلأ'],
  ['en-US','English · US','How is my project going today'],
  ['en-GB','English · UK','How is my project going today']
];
const sampleName='مريم حسن';
const egyptianSamples=['ممكن تبعتلي ملخص الشغل لما تخلص','الاجتماع بكرة الساعة ٣ ونص',
  sampleName+' دفعت الفاتورة رقم ٤٢٧'];
export function samplePhrases(locale){
  const first=speechLocales.find(([key])=>key===locale)?.[2];
  return !first?[]:locale==='ar-EG'?[first,...egyptianSamples]:[first];
}

// The displayed sample is fixed. Compare literal fields locally, separately
// from word error rate. A number written out in words requires human review.
function sampleFields(phrase,heard){
  const expected=speechKey(phrase),digits=expected.match(/[0-9]+/u)?.[0];
  if(!digits)return {};
  const actual=speechKey(heard),numbers=actual.split(' ').filter(word=>/[0-9]/u.test(word));
  const result={numberMatched:numbers.length===1&&numbers[0]===digits};
  if(phrase.startsWith(sampleName+' '))result.nameMatched=(actual+' ').startsWith(speechKey(sampleName)+' ');
  return result;
}
const reviewFields=entry=>entry?.nameMatched===false||entry?.numberMatched===false;
const validVoiceTag=tag=>typeof tag==='string'&&/^[a-z]{2,3}(?:[-_][a-z]{2})?$/i.test(tag);

// API presence is only a diagnostic hint. Never request a permission, inspect
// device identifiers or claim that speech works before a real attempt.
export function voiceDeviceCapabilities(client){
  const android=client.LordSpeech,ios=client.webkit?.messageHandlers?.LordSpeech;
  const route=android?'android-bridge':ios?'ios-bridge':'browser';
  const bridge=android||ios;
  const callable=typeof bridge?.postMessage==='function';
  return {
    route,secureOrigin:client.isSecureContext===true,
    recognitionApi:bridge?callable:typeof (client.SpeechRecognition||client.webkitSpeechRecognition)==='function',
    playbackApi:bridge?callable:typeof client.SpeechSynthesisUtterance==='function'&&typeof client.speechSynthesis?.speak==='function'
  };
}

// One aggregate for this open test only. Persist neither recognized text,
// identifiers, microphone data nor untrusted error strings from the bridge.
export function voiceMeasurements(locale,client){
  const phrases=samplePhrases(locale);
  if(!phrases.length)throw Error('locale');
  const capabilities=voiceDeviceCapabilities(client),{route}=capabilities;
  const metrics=new Map();
  function note({action,index,server=false,elapsed,heard,error,playbackLocale}){
    if(!['listen','speak'].includes(action)||!Number.isInteger(index)||!phrases[index]||
       !Number.isFinite(elapsed)||elapsed<0||action==='listen'&&server)throw Error('invalid');
    const channel=server?'server':route,key=channel+'/'+action+'/'+index;
    const entry=metrics.get(key)||{channel,action,phrase:index+1,attempts:0,successes:0,elapsedMs:0};
    const score=!error&&action==='listen'?phraseScore(phrases[index],heard):null;
    entry.attempts++;
    entry.elapsedMs+=Math.round(elapsed);
    delete entry.listenerFeedback;
    delete entry.playbackLocale;
    delete entry.lastError;
    delete entry.nameMatched;
    delete entry.numberMatched;
    if(error){
      entry.lastError=['denied','silence','unavailable','timeout','tts_language','tts_empty','tts_blocked','tts_server'].includes(error)?error:'error';
    }else{
      entry.successes++;
      if(score){
        Object.assign(score,sampleFields(phrases[index],heard));
        if(score.nameMatched!==undefined)entry.nameMatched=score.nameMatched;
        if(score.numberMatched!==undefined)entry.numberMatched=score.numberMatched;
        entry.errors=(entry.errors??0)+score.errors;
        entry.words=(entry.words??0)+score.words;
      }
      if(action==='speak'&&!server&&validVoiceTag(playbackLocale))
        entry.playbackLocale=playbackLocale;
    }
    metrics.set(key,entry);
    return score;
  }
  function ratePlayback(index,server,rating){
    const key=(server?'server':route)+'/speak/'+index;
    const entry=metrics.get(key);
    if(!Number.isInteger(index)||!entry||entry.lastError||!['clear','unclear','silent'].includes(rating))return false;
    entry.listenerFeedback=rating;
    return true;
  }
  function report(){
    const checks=Array.from(metrics.values(),entry=>({...entry}));
    if(!checks.length)return;
    const words=checks.reduce((n,e)=>n+(e.words||0),0),errors=checks.reduce((n,e)=>n+(e.errors||0),0);
    return {version:2,locale,capabilities:{...capabilities},checks,phrasesTested:checks.filter(e=>e.action==='listen'&&e.successes).length,
      phrasesAvailable:phrases.length,...(words?{words,errors,wordErrorPercent:Math.round(errors*100/words)}:{})};
  }
  return {note,report,ratePlayback};
}
// A completed playback callback proves neither audibility nor dialect. Track
// the selected output independently, including the latest failed retry.
export function voiceChecklist(report,server=false){
  const {checks,locale,capabilities:{route}}=report;
  const phrases=samplePhrases(locale),channel=server?'server':route;
  let heard=0,clear=0,unrated=0,unclear=0,otherLocale=0;
  const todo=[];
  for(let index=0;index<phrases.length;index++){
    const trial=(action,path)=>checks.find(e=>e.phrase===index+1&&e.action===action&&e.channel===path);
    const mic=trial('listen',route),speaker=trial('speak',channel);
    if(mic?.successes&&!mic.lastError)heard++;
    if(!mic?.successes||mic.lastError||reviewFields(mic))todo.push({index,action:'listen'});
    if(speaker?.playbackLocale&&speaker.playbackLocale.replace('_','-').toLowerCase()!==locale.toLowerCase())otherLocale++;
    if(!speaker?.successes||speaker.lastError)todo.push({index,action:'speak'});
    else if(!speaker.listenerFeedback){unrated++;todo.push({index,action:'rate'})}
    else if(speaker.listenerFeedback==='clear')clear++;
    else{unclear++;todo.push({index,action:'speak'})}
  }
  return {heard,clear,unrated,unclear,otherLocale,todo};
}
// Project only numeric session totals. Browser family is a self-report, never
// a device identifier or hardware attestation. No raw UA or phrases leave here.
export function speechFeedbackMetrics(report,client){
  if(report?.version!==2||report.locale!=='ar-EG'||!report.checks.length)return;
  let route=report.capabilities.route;
  if(route==='browser'){
    const ua=client.navigator?.userAgent||'';
    if(/Android/i.test(ua))route='android-web';
    else if(/iPad|iPhone|iPod/i.test(ua)||/Macintosh/i.test(ua)&&client.navigator?.maxTouchPoints>1)route='ios-web';
  }
  const m={mic:0,heard:0,listenMs:0,words:0,errors:0,phrases:0,
    device:0,devicePlayed:0,deviceRated:0,deviceClear:0,deviceMs:0,
    server:0,serverPlayed:0,serverRated:0,serverClear:0,serverMs:0};
  for(const check of report.checks){
    if(check.action==='listen'){
      m.mic+=check.attempts;m.heard+=check.successes;m.listenMs+=check.elapsedMs;
      m.words+=check.words||0;m.errors+=check.errors||0;
      if(check.successes&&!check.lastError)m.phrases++;
    }else if(check.action==='speak'){
      const k=check.channel==='server'?'server':'device';
      m[k]+=check.attempts;m[k+'Played']+=check.successes;m[k+'Ms']+=check.elapsedMs;
      if(check.listenerFeedback&&!check.lastError){
        m[k+'Rated']++;
        if(check.listenerFeedback==='clear')m[k+'Clear']++;
      }
    }
  }
  return {route,metrics:m};
}
export function voiceChoices(client){
  // Older wrappers hardcode en-US for every tag other than ar-EG.
  const version=Number(/(?:^|\s)LordVoice\/(\d+)(?:\s|$)/.exec(client.navigator?.userAgent||'')?.[1]);
  const limited=(client.LordSpeech||client.webkit?.messageHandlers?.LordSpeech)&&!(version>=2);
  return speechLocales.filter(([id])=>!limited||id==='ar-EG'||id==='en-US');
}
export function voicePicker(select,tr,previous){
  const choices=voiceChoices(window),base=tr('ar-EG','en-US');
  select.replaceChildren(...choices.map(([tag,label])=>new Option(label,tag)));
  select.setAttribute('aria-label',tr('لغة الصوت','Voice language'));
  const preferred=(navigator.languages||[]).find(tag=>tag.startsWith(base.slice(0,3))&&choices.some(([id])=>id===tag));
  select.value=previous||preferred||base;
  if(!select.value)select.value=base;
}
// Normalize recognition spelling variants only for local controls and scoring.
// Submitted utterances and direction drafts always retain their original text.
export function speechKey(text){
  return text.normalize('NFKC').toLowerCase().replace(/[’]/gu,"'")
    .replace(/[\u0640\u064b-\u065f\u0670]/gu,'').replace(/[أإآٱ]/gu,'ا').replace(/ى/gu,'ي')
    .replace(/[٠-٩]/gu,d=>String(d.charCodeAt(0)-1632))
    .replace(/[۰-۹]/gu,d=>String(d.charCodeAt(0)-1776))
    .replace(/[^\p{L}\p{N}']+/gu,' ').trim();
}
export function spokenCommand(text){
  return speechKey(text).replace(/^(?:(?:لو سمحتي?|يا لورد|من فضلك|بعد اذنك|ممكن|please) )+/u,'')
    .replace(/ (?:لو سمحتي?|يا لورد|من فضلك|بعد اذنك|please)$/u,'');
}
export function stopTalking(text,short=false){
  const key=spokenCommand(text);
  return /^(?:stop listening|pause voice|stop talking|end (?:the )?(?:call|voice chat)|(?:ا?وقفي?|ا?قفلي?|سكري?|انهي|اطفي|اقطعي?) (?:الصوت|المكالم[هة]|المحادث[هة] الصوتي[هة]|الاستماع|المايك|الم(?:اي|ي)كر(?:و)?فون))$/u.test(key)||
    short&&/^(?:stop|توقفي?|وقفي?|كفاي[هة](?: كد[هة])?|(?:بس|خلاص) كد[هة]|خلص هيك|بس خلاص)$/u.test(key);
}
// Levenshtein distance on words. Insertions may make WER greater than 100%.
// This is a single prompted phrase score, never a claim about an accent.
export function phraseScore(expected,heard){
  const words=s=>speechKey(s).split(' ').filter(Boolean);
  const target=words(expected),input=words(heard);
  if(!target.length||target.length>100||input.length>1000)throw Error('long');
  const row=Array.from({length:target.length+1},(_,i)=>i);
  for(const actual of input){
    let last=row[0]++;
    for(let i=1;i<row.length;i++){
      const old=row[i];
      row[i]=Math.min(row[i-1]+1,old+1,last+(target[i-1]===actual?0:1));
      last=old;
    }
  }
  return {errors:row.at(-1),words:target.length};
}

export function playbackHint(code,tr){
  switch(code){
    case 'tts_empty':return tr('المتصفح مش لاقي أصوات للقراءة. فعّل تحويل النص لكلام في إعدادات الجهاز أو جرّب متصفح تاني.','No reading voices found. Enable text-to-speech in device settings or try another browser.');
    case 'tts_language':return tr('مفيش صوت متاح للغة دي. نزّل صوت للغة المختارة من إعدادات الجهاز أو غيّر لغة الصوت.','Install a voice for this language in device settings or change the voice language.');
    case 'tts_blocked':return tr('المتصفح منع تشغيل الصوت. اسمح للصوت على الموقع واضغط اختبار السماعة.','Allow sound for this site, then tap Test speaker.');
    case 'tts_error':return tr('تعذّرت القراءة. راجع مخرج الصوت وخدمة تحويل النص لكلام وجرّب اختبار السماعة تاني.','Check your audio output and text-to-speech service, then try Test speaker again.');
  }
}

// Independent, one-shot recorder. Only an explicit click can open the mic.
// No request carries audio, and a successful transcript is always a draft.
export function canDictate(client=window){
  return !client.LordSpeech&&!client.webkit?.messageHandlers?.LordSpeech&&
    !/AgentPlatform(?:Android|IOS)\//.test(client.navigator?.userAgent||'')&&
    !!(client.MediaRecorder&&client.navigator?.mediaDevices?.getUserMedia);
}
export function localSpeechLabel(tr){
  return tr('إملاء على الجهاز','On-device dictation');
}
export function localDictation({locale,tr,signal,active}){
  if(signal.aborted||!active()||!canDictate())return Promise.resolve(null);
  return new Promise(resolve=>{
    function node(tag,label=''){
      const item=document.createElement(tag);
      item.textContent=label;
      if(tag==='button')item.type='button';
      return item;
    }
    const panel=node('dialog'),title=node('h2',localSpeechLabel(tr)),note=node('small'),status=node('p');
    const actions=node('div'),audio=node('audio'),record=node('button'),finish=node('button'),convert=node('button');
    const enhanced=node('label'),quality=node('input');
    quality.type='checkbox';enhanced.hidden=true;
    const cancel=node('button',tr('إلغاء','Cancel')),controller=new AbortController();
    const abort=()=>close(null);
    panel.className='creation-dialog voice-local';
    panel.setAttribute('aria-label',title.textContent);
    status.setAttribute('role','status');
    status.textContent=tr('بنتأكد إن المتصفح بيدعم الإملاء…','Checking browser support…');
    actions.className='voice-actions';
    record.className=convert.className='primary';
    record.textContent=tr('ابدأ التسجيل','Start recording');
    finish.textContent=tr('أوقف التسجيل','Stop recording');
    convert.textContent=tr('حوّل التسجيل لنص','Transcribe on device');
    audio.controls=true;audio.preload='metadata';audio.setAttribute('aria-label',tr('اسمع تسجيلك','Review recording'));
    audio.hidden=record.hidden=finish.hidden=convert.hidden=true;
    const partial=node('button',tr('راجع النص الجزئي','Review partial draft'));
    partial.hidden=true;
    actions.append(record,finish,convert,partial,cancel);
    panel.append(title,note,enhanced,status,audio,actions);
    document.body.append(panel);
    let stream,recorder,stopTimer,started,url,clip,closed=false,engine,missing='';
    const monitor=setInterval(()=>{
      if(!valid())return abort();
      if(!finish.hidden){
        const seconds=Math.max(0,Math.ceil((started+30000-performance.now())/1000));
        const label=tr('بنسجّل… متبقي '+seconds+' ثانية','Recording… '+seconds+' seconds left');
        if(status.textContent!==label)status.textContent=label;
      }
    },250);
    function valid(){return !closed&&panel.open&&!signal.aborted&&!document.hidden&&active()}
    function stopTracks(){
      clearTimeout(stopTimer);
      stream?.getTracks().forEach(t=>t.stop());stream=null;
    }
    function discard(){
      if(recorder){
        recorder.ondataavailable=recorder.onerror=recorder.onstop=null;
        if(recorder.state!=='inactive')try{recorder.stop()}catch{}
        recorder=null;
      }
      stopTracks();
      if(url){
        audio.pause();audio.removeAttribute('src');audio.load();
        URL.revokeObjectURL(url);url=null;
      }
      partial.onclick=null;partial.hidden=true;missing='';
      clip=null;audio.hidden=finish.hidden=convert.hidden=true;
    }
    function close(value){
      if(closed)return;
      closed=true;clearInterval(monitor);controller.abort();
      signal.removeEventListener('abort',abort);
      discard();panel.close();panel.remove();resolve(value);
    }
    cancel.onclick=panel.oncancel=panel.onclose=abort;
    signal.addEventListener('abort',abort,{once:true});
    panel.showModal();
    const messages={
      unsupported:tr('المتصفح مش بيدعم الإملاء المحلي. جرّب جهاز تاني أو اكتب رسالتك.','On-device speech is unavailable here. Try another device or type instead.'),
      download:tr('فشل تنزيل النموذج. راجع الاتصال والمساحة وجرب التحويل تاني.','Check your connection and available storage, then try transcribing again.'),
      audio:tr('تعذّرت قراءة التسجيل. جرّب تسجّل تاني.','Could not read the recording. Try recording again.'),
      limit:tr('التسجيل طويل أو حجمه كبير. سجّل مقطع أقصر.','Recording too long or large. Record a shorter clip.'),
      'no-speech':tr('ما سمعتش كلام واضح. قرّب الميكروفون وسجّل تاني.','No clear speech detected. Move closer and record again.'),
      timeout:tr('التحويل أخد وقت طويل. جرّب تسجيل أقصر.','Transcription timed out. Try a shorter clip.'),
      busy:tr('فيه تحويل شغّال على الجهاز. استنى لما يخلص وجرب تاني.','Another transcription is running. Wait for it to finish and try again.'),
      engine:tr('تعذّر تشغيل النموذج على الجهاز. جرّب تقفل تبويبات تانية أو اكتب رسالتك.','Could not start the on-device model. Close other tabs or type instead.')
    };
    import('./offline-speech.js').then(module=>{
      if(!valid())return abort();
      if(!module.speechSupported()){status.textContent=messages.unsupported;return}
      engine=module;
      const size=module.speechDownloadMB,more=module.speechEnhancedMB;
      note.textContent=tr('التسجيل لحد ٣٠ ثانية وبيفضل على جهازك. أول تحويل بينزّل نموذج حوالي '+size+' ميجابايت وممكن يتحفظ في المتصفح. التحويل من غير توكنات. راجع النص قبل إرساله من باقتك.',
        'Record up to 30 seconds. Audio stays on this device. First use downloads about '+size+' MB, which the browser can cache. Transcription uses no tokens. Review the text before sending with your plan.');
      if(Number.isFinite(more)&&(navigator.deviceMemory==null||navigator.deviceMemory>=8)){
        enhanced.append(quality,node('span',tr('نموذج أكبر · حوالي '+more+' ميجابايت. يفضّل على كمبيوتر بذاكرة ٨ جيجابايت أو أكتر. ممكن ياخد وقت أطول.',
          'Larger model · about '+more+' MB. Best on a computer with 8 GB RAM or more. May take longer.')));
        if(locale==='ar-EG')enhanced.append(node('small',tr(
          'للعامية المصرية، جرّب النموذج الأكبر لو جهازك مناسب وراجع النتيجة.',
          'For Egyptian Arabic, try the larger model on a capable device and review the result.')));
        enhanced.hidden=false;
      }
      status.textContent=tr('الميكروفون مغلق','Microphone off');
      record.hidden=false;
    }).catch(()=>{if(valid())status.textContent=messages.unsupported});
    function failed(message){
      discard();record.hidden=quality.disabled=false;status.textContent=message;
    }
    record.onclick=async()=>{
      if(!valid()||!engine||record.hidden)return;
      discard();record.hidden=quality.disabled=true;
      status.textContent=tr('في انتظار إذن الميكروفون…','Waiting for microphone access…');
      try{
        const input=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,noiseSuppression:true,echoCancellation:true}});
        if(!valid()){input.getTracks().forEach(t=>t.stop());return abort()}
        stream=input;
        const rec=recorder=new MediaRecorder(stream,{audioBitsPerSecond:64000});
        const chunks=[];let bytes=0;
        rec.ondataavailable=({data})=>{
          if(rec!==recorder||!data.size)return;
          bytes+=data.size;
          if(bytes>2*1024*1024)return failed(messages.limit);
          chunks.push(data);
        };
        rec.onerror=()=>{if(rec===recorder)failed(messages.audio)};
        rec.onstop=()=>{
          if(rec!==recorder)return;
          stopTracks();recorder=null;
          if(!valid())return abort();
          if(!bytes)return failed(messages.audio);
          clip=new Blob(chunks,{type:rec.mimeType||chunks[0].type});
          url=URL.createObjectURL(clip);audio.src=url;
          finish.hidden=true;quality.disabled=false;
          audio.hidden=convert.hidden=record.hidden=false;
          record.textContent=tr('سجّل من جديد','Record again');
          status.textContent=tr('الميكروفون مغلق. اسمع التسجيل أو حوّله لنص.','Microphone off. Listen or transcribe.');
        };
        rec.start(500);started=performance.now();
        finish.hidden=false;
        status.textContent=tr('بنسجّل…','Recording…');
        stopTimer=setTimeout(stopRecording,30000);
      }catch(e){
        if(valid())failed(e.name==='NotAllowedError'?tr('اسمح باستخدام الميكروفون للموقع.','Allow microphone access for this site.'):messages.audio);
        else abort();
      }
    };
    function stopRecording(){
      if(finish.hidden||!recorder)return;
      finish.hidden=true;
      try{if(recorder.state!=='inactive')recorder.stop()}catch{failed(messages.audio)}
      stopTracks();
    }
    finish.onclick=stopRecording;
    convert.onclick=async()=>{
      if(!valid())return abort();
      if(!clip||convert.hidden)return;
      // Keep the partial draft recoverable if a different model fails.
      const previous=partial.hidden?'':missing;
      partial.hidden=record.hidden=convert.hidden=audio.hidden=quality.disabled=true;audio.pause();
      status.textContent=tr('بنحضّر النموذج على جهازك…','Preparing the local model…');
      try{
        const answer=await engine.recognizeSpeech(clip,locale,controller.signal,progress=>{
          if(!valid())return;
          const pct=Number.isFinite(progress.percent)?' '+Math.round(Math.max(0,Math.min(100,progress.percent)))+'%':'';
          status.textContent=(progress.phase==='loading'?tr('تحميل النموذج…','Loading model…'):tr('تحويل الصوت لنص…','Transcribing…'))+pct;
        },!enhanced.hidden&&quality.checked?{quality:'small'}:{});
        if(!valid())return abort();
        if(!answer?.text?.trim())throw Error('no-speech');
        if(answer.gaps?.length){
          const ranges=answer.gaps.map(g=>g.start.toFixed(1)+'–'+g.end.toFixed(1)+'s').join(' · ');
          status.textContent=tr('فيه أجزاء مظهرش ليها نص. اسمع التسجيل عند ','Some audio has no transcript. Check the recording at ')+ranges;
          partial.hidden=audio.hidden=record.hidden=false;
          if(!enhanced.hidden){
            quality.disabled=convert.hidden=false;
            status.textContent+=' '+tr('تقدر تغيّر النموذج وتعيد التحويل بنفس التسجيل.','You can change model and retry with this recording.');
          }
          missing=status.textContent;
          partial.onclick=()=>valid()?close(answer.text.trim()):abort();
          return;
        }
        close(answer.text.trim());
      }catch(e){
        if(!valid()||e.name==='AbortError')return abort();
        status.textContent=messages[e.message]||messages.engine;
        if(previous){partial.hidden=false;status.textContent+=' '+previous}
        record.hidden=convert.hidden=audio.hidden=quality.disabled=false;
      }
    };
  });
}

// Each invocation owns the microphone OR playback. Late events from a stopped
// session cannot submit another message or turn the microphone back on.
let activeSpeech;
export function speechDevice(){
  const android=window.LordSpeech,ios=window.webkit?.messageHandlers?.LordSpeech;
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  const tts=window.speechSynthesis;
  let cancel;
  function stop(){cancel?.();cancel=null}
  function perform(action,lang,text='',interim=()=>{},playbackLocale=()=>{}){
    activeSpeech?.();
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID();
      let done=false,cleanup=()=>{};
      const finish=(event,value='')=>{
        if(done)return;
        done=true;clearTimeout(timer);
        if(cancel===activeSpeech)activeSpeech=null;
        cancel=null;cleanup();
        if(event==='done')resolve(value);else reject(Error(event));
      };
      const timer=setTimeout(()=>finish('timeout'),action==='speak'?60000:55000);
      activeSpeech=cancel=()=>finish('stopped');
      try{
        if(android||ios){
          const reply=d=>{
            if(done)return;
            if(action==='speak'&&d?.event==='done'&&validVoiceTag(d.playbackLocale))playbackLocale(d.playbackLocale);
            finish(d?.event||'error',d?.text);
          };
          const send=data=>android?android.postMessage(JSON.stringify(data)):ios.postMessage(data);
          const packet={id,action,lang,text,...(android&&action==='listen'?{partial:'yes'}:{})};
          cleanup=()=>{
            if(android)android.onmessage=null;
            try{send({id,action:'stop'})?.catch(()=>{})}catch{}
          };
          if(android){
            android.onmessage=e=>{
              try{
                const d=JSON.parse(e.data);
                if(d.id!==id||done)return;
                if(d.event==='interim'){
                  if(action==='listen'&&typeof d.text==='string'&&d.text.length<=2000)interim(d.text);
                  return;
                }
                reply(d);
              }catch{finish('error')}
            };
            send(packet);
          }else send(packet).then(reply,()=>finish('error'));
          return;
        }
        if(action==='speak'&&(!tts||!window.SpeechSynthesisUtterance))return finish('tts_empty');
        if(action!=='speak'&&!Recognition)return finish('unavailable');
        if(action==='speak'){
          const line=new window.SpeechSynthesisUtterance(text);
          line.lang=lang;
          // Browser voice inventories can arrive asynchronously in several batches.
          // Only use a regional fallback within the requested language.
          let waiting,started=false;
          const changed=()=>play(false);
          const detach=()=>{clearTimeout(waiting);tts.removeEventListener?.('voiceschanged',changed)};
          cleanup=()=>{
            detach();line.onend=line.onerror=null;
            if(started)try{tts.cancel()}catch{}
          };
          function play(last){
            if(done||started)return;
            try{
              const voices=tts.getVoices(),tag=v=>(v.lang||'').toLowerCase().replace('_','-');
              const voice=voices.find(v=>tag(v)===lang.toLowerCase())||voices.find(v=>tag(v).split('-')[0]===lang.split('-')[0]);
              if(!voice){
                if(last)finish(voices.length?'tts_language':'tts_empty');
                return;
              }
              started=true;detach();line.voice=voice;playbackLocale(voice.lang);
              line.onend=()=>finish('done');
              line.onerror=e=>finish(e.error==='not-allowed'?'tts_blocked':
                ['language-unavailable','voice-unavailable'].includes(e.error)?'tts_language':'tts_error');
              tts.speak(line);
            }catch{finish('tts_error')}
          }
          tts.addEventListener?.('voiceschanged',changed);
          waiting=setTimeout(()=>play(true),1200);
          play(false);
        }else{
          const mic=new Recognition();
          mic.lang=lang;mic.continuous=false;mic.interimResults=true;
          mic.onresult=e=>{
            if(done)return;
            const parts=Array.from(e.results);
            const value=parts.map(p=>p[0]?.transcript?.trim()).filter(Boolean).join(' ');
            if(parts.every(p=>p.isFinal))finish(value?'done':'silence',value);
            else interim(value);
          };
          mic.onerror=e=>finish(['not-allowed','service-not-allowed'].includes(e.error)?'denied':
            e.error==='no-speech'?'silence':e.error==='language-not-supported'?'unavailable':'error');
          mic.onend=()=>finish('silence');
          cleanup=()=>{mic.onresult=mic.onerror=mic.onend=null;try{mic.abort()}catch{}};
          mic.start();
        }
      }catch{finish('error')}
    });
  }
  return {perform,stop};
}

// Optional echo-cancelled microphone during playback. The device still does
// speech recognition and synthesis. Only Talk can confirm an interruption.
export async function monitorPlayback(s,live,submit,onLost,client=window){
  const ctx=new client.AudioContext({sampleRate:24000});
  let stream,node;
  const ended=()=>{if(live())onLost(Error('capture_lost'))};
  const release=()=>{
    s.gate=null;
    if(node){node.port.onmessage=null;node.disconnect();node=null}
    stream?.getTracks().forEach(t=>{t.removeEventListener('ended',ended);t.stop()});
    stream=null;
    if(ctx.state!=='closed')ctx.close().catch(()=>{});
  };
  s.release=release;
  try{
    if(ctx.sampleRate!==24000)throw Error();
    await ctx.resume();
    if(!live())return release();
    stream=await client.navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,channelCount:1}});
    if(!live())return release();
    const tracks=stream.getAudioTracks();
    if(!tracks.length||tracks.some(t=>t.readyState==='ended'))throw Error('capture_lost');
    for(const track of tracks)track.addEventListener('ended',ended);
    const enable=active=>stream.getAudioTracks().forEach(track=>{track.enabled=active});
    enable(false);
    await ctx.audioWorklet.addModule('/voice-pcm.js');
    if(!live())return release();
    node=new client.AudioWorkletNode(ctx,'talk-frames',{numberOfInputs:1,numberOfOutputs:0});
    ctx.createMediaStreamSource(stream).connect(node);
    s.gate=active=>{enable(active);node.port.postMessage(active)};
    let sending=false;
    node.port.onmessage=async({data})=>{
      if(!live()||!stream||!s.playing||s.interrupt||sending)return;
      const turn=s.turn;
      sending=true;
      try{await submit(btoa(String.fromCharCode(...new Uint8Array(data))),turn)}
      finally{sending=false}
    };
  }catch(e){
    release();
    throw Error(e?.name==='NotAllowedError'?'denied':e?.message==='capture_lost'?'capture_lost':'monitor');
  }
}

// Explicit opt-in. Unlock audio on the initial user gesture. Send only the
// displayed sample or a bounded, completed assistant reply to the same origin.
export function serverSpeaker(request,live,expectedHandle){
  const ctx=new window.AudioContext();
  const ready=ctx.resume().then(()=>ctx.state==='running',()=>false);
  let current,closed=false;
  function stop(){
    const was=current;
    current=null;
    was?.abort();
  }
  async function play(value){
    if(closed||!live())throw Error('stopped');
    stop();
    const ctrl=current=new AbortController();
    const signal=AbortSignal.any([ctrl.signal,AbortSignal.timeout(24000)]);
    const valid=()=>!closed&&current===ctrl&&!ctrl.signal.aborted&&live();
    const body=value.replace(/[`*_#>]/g,'').trim().slice(0,1800).toWellFormed();
    if(!body)return;
    try{
      if(!await ready||ctx.state!=='running')throw Error('tts_blocked');
      if(!valid())throw Error('stopped');
      const {base64}=await request('/api/lord',{action:'transform',format:'wav',language:'ar',body,expectedHandle},signal);
      if(!valid())throw Error('stopped');
      if(typeof base64!=='string'||base64.length>16777216)throw Error('tts_error');
      const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
      const buffer=await ctx.decodeAudioData(bytes.buffer);
      if(!valid())throw Error('stopped');
      await new Promise((resolve,reject)=>{
        const source=ctx.createBufferSource();
        source.buffer=buffer;source.connect(ctx.destination);
        const ended=()=>{
          ctrl.signal.removeEventListener('abort',abort);
          source.onended=null;source.disconnect();
        };
        const abort=()=>{
          ended();try{source.stop()}catch{}
          reject(Error('stopped'));
        };
        ctrl.signal.addEventListener('abort',abort,{once:true});
        source.onended=()=>{ended();resolve()};
        try{source.start()}catch(e){ended();reject(e)}
      });
    }catch(e){
      if(!valid())throw Error('stopped');
      if(e.message==='tts_blocked')throw e;
      throw Error('tts_server');
    }finally{if(current===ctrl)current=null}
  }
  return {play,stop,close(){if(closed)return;closed=true;stop();ctx.close().catch(()=>{})}};
}

export function voiceChat({owner,lang,turn,explain,liveTalk,request,thread}){
  const $=id=>document.getElementById(id);
  const dialog=$('voiceDialog'),status=$('voiceStatus'),user=$('heardText'),text=$('spokenText');
  const start=$('startVoice'),pause=$('pauseVoice'),end=$('endVoice'),skip=$('skipVoice'),locale=$('voiceLocale');
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  const device=speechDevice(),serverVoice=$('serverVoice'),serverOption=$('serverVoiceOption');
  const useServer=()=>!serverOption.hidden&&serverVoice.checked;
  const check=$('checkVoice'),option=$('bargeOption'),barge=$('bargeVoice');
  const review=$('voiceReview'),draft=$('voiceDraft'),edit=$('voiceEdit'),send=$('voiceSend'),retry=$('voiceRetry'),local=$('voiceLocal');
  const test=$('voiceTest'),sample=$('testPhrase'),result=$('sampleResult'),mic=$('sampleMic'),speaker=$('sampleSpeaker');
  const nextSample=document.createElement('button'),saveCheck=document.createElement('button'),stats=document.createElement('p');
  const routeInfo=document.createElement('p'),rating=document.createElement('select');
  const guide=document.createElement('button');
  guide.id='voiceTestNext';guide.type='button';guide.hidden=true;
  const selectCheck=document.createElement('button'),reportText=document.createElement('textarea');
  nextSample.type=saveCheck.type=selectCheck.type='button';
  reportText.readOnly=true;reportText.dir='ltr';reportText.wrap='soft';reportText.rows=6;
  reportText.autocomplete='off';reportText.spellcheck=false;
  reportText.id='voiceReportText';selectCheck.setAttribute('aria-controls',reportText.id);
  routeInfo.id='voiceRoute';rating.id='speakerFeedback';
  stats.setAttribute('role','status');
  saveCheck.hidden=selectCheck.hidden=reportText.hidden=nextSample.hidden=rating.hidden=true;
  mic.parentNode.append(nextSample);
  sample.before(routeInfo);
  const permit=document.createElement('label'),approveShare=document.createElement('input');
  const description=document.createElement('span'),share=document.createElement('button'),notice=document.createElement('p');
  approveShare.type='checkbox';approveShare.autocomplete='off';approveShare.id='voiceOptIn';
  permit.append(approveShare,description);share.type='button';share.id='voiceShare';
  notice.setAttribute('role','status');permit.hidden=share.hidden=notice.hidden=true;
  test.append(rating,stats,guide,saveCheck,selectCheck,reportText,permit,share,notice);
  let shared=false,sending=false,pending,feedbackAbort;
  function resetSharing(){
    feedbackAbort?.abort();feedbackAbort=null;
    pending=null;shared=sending=approveShare.checked=false;
    share.disabled=true;approveShare.disabled=false;
    permit.hidden=share.hidden=notice.hidden=true;notice.textContent='';
  }
  approveShare.onchange=()=>{share.disabled=!approveShare.checked||shared||sending||!!session};
  share.onclick=async()=>{
    if(shared||sending||!approveShare.checked||share.hidden||!currentReport()||locale.value!=='ar-EG')return;
    const source=measurements,active=()=>source===measurements&&measurementOwner===owner()&&dialog.open&&test.open;
    // A lost response may have already been committed. Retry the identical
    // aggregate only, even when a later local test changed its counters.
    pending??={version:2,locale:'ar-EG',approved:true,nonce:crypto.randomUUID(),
      day:Math.floor(Date.now()/86400000),...speechFeedbackMetrics(source.report(),window)};
    sending=share.disabled=approveShare.disabled=true;
    notice.hidden=false;notice.textContent=tr('جارٍ إرسال القياسات…','Sharing measurements…');
    const ctrl=feedbackAbort=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),12000);
    try{
      const saved=await request('/api/voice-feedback',pending,ctrl.signal);
      if(!active())return;
      if(!saved?.ok)throw Error('failed');
      shared=true;permit.hidden=share.hidden=true;
      notice.textContent=tr('تم إرسال الملخص مرة واحدة. أي قياسات لاحقة تفضل على الجهاز.',
        'Summary shared once. Later checks stay on this device.');
    }catch{
      if(!active())return;
      approveShare.checked=false;
      notice.textContent=tr('لم يتأكد الاستلام. إعادة المحاولة ترسل نفس الملخص السابق فقط.',
        'Receipt unconfirmed. Retrying sends only the earlier summary.');
      share.textContent=tr('إعادة إرسال الملخص السابق','Retry earlier summary');
    }finally{
      clearTimeout(timer);
      if(active()){sending=approveShare.disabled=false;feedbackAbort=null}
    }
  };
  let sampleIndex=0,measurements,measurementOwner,lastPlayback;
  function clearRating(){
    lastPlayback=null;rating.hidden=true;rating.value='';
  }
  function clearMeasurements(){
    resetSharing();
    description.textContent=tr(' أوافق على مشاركة ملخص اختبار المصري مع إدارة لورد. نوع التطبيق أو المتصفح، وأعداد المحاولات والأخطاء والأزمنة وتقييماتي للسماعة. بدون تسجيل أو نص أو اسم حساب في التقرير.',
      ' I agree to share an Egyptian Arabic test summary with Lord administrators. It includes the app or browser family, counts, errors, timing and playback ratings. No audio, transcript or account name in the report.');
    share.textContent=tr('مشاركة قياسات الاختبار','Share test summary');
    measurements=measurementOwner=null;
    sampleIndex=0;stats.textContent='';saveCheck.hidden=guide.hidden=true;
    clearRating();selectCheck.hidden=reportText.hidden=true;reportText.value='';
  }
  function updateMeasurements(){
    const summary=measurements?.report();
    if(!summary)return;
    const {heard,clear,unrated,unclear,otherLocale,todo}=voiceChecklist(summary,useServer());
    const total=summary.phrasesAvailable;
    const parts=[tr('تم التعرف على ','Speech recognized ')+heard+' / '+total,
      (useServer()?tr('صوت الخادم','Server playback'):tr('صوت الجهاز','Device playback'))+
        tr(' · سمعت بوضوح ',' · Heard clearly ')+clear+' / '+total];
    if(unrated)parts.push(tr('بدون تقييم للسماعة ','Unrated playback ')+unrated);
    if(unclear)parts.push(tr('لم يُسمع بوضوح ','Not heard clearly ')+unclear);
    if(otherLocale)parts.push(tr('الجهاز أبلغ عن إعداد لغة مختلف.','The device reported a different voice locale.'));
    if(summary.checks.some(reviewFields))
      parts.push(tr('راجع الاسم أو الرقم في الجمل اللي ما اتطابقتش.','Manually review the name or number in samples with a mismatch.'));
    const next=todo[0];
    guide.hidden=!next;
    if(next){
      const rate=next.action==='rate'&&lastPlayback?.index===next.index&&lastPlayback.server===useServer();
      guide.textContent=(next.action==='listen'?tr('راجع الميكروفون','Review microphone'):
        rate?tr('قيّم وضوح الصوت','Rate playback'):tr('راجع السماعة','Review speaker'))+
        tr(' · جملة ',' · Phrase ')+(next.index+1);
    }
    if(summary.words)parts.push(tr('نسبة أخطاء الكلمات المجمعة ','Combined word error rate ')+summary.wordErrorPercent+'%');
    stats.textContent=parts.join(' · ');
    reportText.value=JSON.stringify(summary,null,2);
    saveCheck.hidden=selectCheck.hidden=false;
    if(!shared&&!sending){
      permit.hidden=share.hidden=summary.locale!=='ar-EG'||typeof globalThis.crypto?.randomUUID!=='function';
      // A rating or retry may have changed the summary since the last choice.
      approveShare.checked=false;share.disabled=true;
    }
  }
  function currentReport(){
    if(session||document.hidden||!dialog.open||!test.open||!owner()||measurementOwner!==owner())return;
    const report=measurements?.report();
    if(!report||report.locale!==locale.value)return;
    return JSON.stringify(report,null,2);
  }
  // Some native WebViews cannot download a blob. Allow manual selection
  // without requesting clipboard access or posting results to the server.
  selectCheck.onclick=()=>{
    const data=currentReport();if(!data)return;
    reportText.value=data;reportText.hidden=false;
    reportText.focus();reportText.select();
  };
  rating.onchange=()=>{
    if(!currentReport()||lastPlayback?.index!==sampleIndex||lastPlayback.server!==useServer())return clearRating();
    if(measurements.ratePlayback(sampleIndex,lastPlayback.server,rating.value))updateMeasurements();
  };
  serverVoice.addEventListener('change',()=>{clearRating();updateMeasurements()});
  // Navigating to the next missing check never starts a recording, plays
  // audio or opens a network connection. The next action stays explicit.
  guide.onclick=()=>{
    if(!currentReport())return;
    const next=voiceChecklist(measurements.report(),useServer()).todo[0];
    if(!next)return;
    if(sampleIndex!==next.index){
      sampleIndex=next.index;user.textContent='';prepareSample(false);
    }
    const target=next.action==='listen'?mic:next.action==='rate'&&!rating.hidden?rating:speaker;
    target.focus();target.scrollIntoView({block:'nearest'});
  };
  saveCheck.onclick=()=>{
    const data=currentReport();if(!data)return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));
    link.download='lord-speech-check.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  const control=(s,op,extra={})=>request('/api/talk',{op,callId:s.id,...extra});
  let session,closing;
  const preferences=new Map();
  function lost(s,e){
    if(session!==s)return;
    stop();show('idle',playbackHint(e.message,tr)||errors[e.message]?.()||errors.talk_offline());
  }
  async function connect(s){
    show('connecting',tr('بنوصل بالمحادثة المباشرة…','Connecting to live voice…'));
    if(closing)await closing;
    if(session!==s)return;
    s.connecting=true;
    let result=await control(s,'open',{language:s.lang.slice(0,2),thread:thread(),deferred:true});
    while(session===s&&result.preparing){
      show('connecting',tr('بنجهّز جلسة الصوت الخاصة بيك. أول اتصال ممكن ياخد دقيقة أو أكتر…','Preparing your private voice session. First connection can take a minute or more…'));
      result=await control(s,'status');
    }
    s.connecting=false;
    if(session!==s)return;
    if(!result.ready)throw Error('talk_offline');
    s.connected=true;
    s.pulse=setInterval(()=>control(s,'ping').catch(e=>lost(s,e)),13000);
  }
  function show(phase,label){
    dialog.dataset.phase=phase;
    status.textContent=label;
    skip.hidden=phase!=='speaking';
    local.hidden=phase!=='idle'||!canDictate();
  }
  function stop(){
    if(!session)return;
    const s=session;
    session=null;
    s.recording?.abort();
    s.speaker?.close();serverVoice.disabled=false;
    local.hidden=!canDictate();
    if(s.recording){
      $('voicePreview').hidden=$('voiceInfo').hidden=false;
      consent();
    }
    s.dismiss?.();
    clearInterval(s.pulse);
    s.release?.();
    device.stop();
    if(s.connected||s.connecting)closing=control(s,'close').catch(()=>{});
    check.hidden=!liveTalk();
    test.hidden=mic.disabled=speaker.disabled=review.disabled=barge.disabled=nextSample.disabled=guide.disabled=saveCheck.disabled=false;
    if(s.sample&&dialog.dataset.phase==='testing')show('idle',errors.stopped());
    start.hidden=false;
    pause.hidden=skip.hidden=true;locale.disabled=false;
  }
  function clear(){
    stop();dialog.close();
    clearMeasurements();
    test.open=false;
    text.textContent=user.textContent=status.textContent=result.textContent=edit.value='';
  }
  const errors={
    tts_server:()=>tr('تعذر تشغيل صوت الخادم. جرب بعد دقيقة أو ألغِ اختيار صوت لورد.','Server playback failed. Try again in a minute or uncheck Lord voice.'),
    talk_offline:()=>tr('تعذر الاتصال بالصوت المباشر. افحص الاتصال قبل البدء.','Live voice is unavailable. Check the connection before starting.'),
    talk_busy:()=>tr('مساحة العمل مشغولة أو المكالمة انتهت. جرّب بعد لحظات.','The workspace is busy or the call ended. Try again shortly.'),
    monitor:()=>tr('تعذّر تشغيل المقاطعة الصوتية. ألغِ الاختيار واستخدم زر المقاطعة.','Voice interruption is unavailable. Uncheck it to use the Interrupt button.'),
    capture_lost:()=>tr('اتقطع اتصال الميكروفون. راجع الإذن والجهاز، وبعدها اضغط ابدأ المحادثة من جديد.','Microphone disconnected. Check the device and permission, then tap Start voice chat again.'),
    denied:()=>tr('اسمح بالميكروفون والتعرّف على الكلام من الإعدادات.','Allow microphone and speech recognition in Settings.'),
    unavailable:()=>tr('الصوت غير متاح على الجهاز أو باللغة دي. جرّب تغيير اللغة أو تحديث التطبيق.','Speech is unavailable on this device or in this language. Try changing language or updating the app.'),
    silence:()=>tr('ما سمعتش كلام واضح. اضغط للبدء من جديد.','I didn’t catch that. Tap Start to try again.'),
    error:()=>tr('تعذر تشغيل الصوت. راجع اتصالك وخدمات الصوت على جهازك.','Check your connection and the speech services on your device.'),
    timeout:()=>tr('انتهت مهلة الصوت.','Voice session timed out.'),
    stopped:()=>tr('المحادثة متوقفة.','Voice paused.'),
    long:()=>tr('الرسالة طويلة. قسّمها لأجزاء أقصر.','Please split that into shorter messages.')
  };
  function consent(){
    const canInterrupt=liveTalk()&&!window.LordSpeech&&!window.webkit?.messageHandlers?.LordSpeech&&
      window.AudioWorkletNode&&window.AudioContext&&navigator.mediaDevices?.getUserMedia;
    option.hidden=!canInterrupt||review.checked;
    if(option.hidden)barge.checked=false;
    $('voiceInfo').textContent=tr('خدمة الصوت على جهازك ممكن تعالج الصوت عبر الإنترنت. ','Your device’s speech service may process audio online. ')+
      (review.checked?tr('راجع الكلام قبل كل إرسال. الميكروفون مغلق وقت المراجعة.','Review each turn before sending. The microphone is off during review.'):
        tr('بعد كل وقفة بنبعت كلامك للشات تلقائيًا.','Each pause automatically sends your words to this chat.'))+
      tr(' الإرسال بيستخدم رصيدك. قل «وقف الصوت» أثناء الاستماع لإيقاف المحادثة.',' Messages use your plan. Say “stop listening” while listening to pause. ')+
      (liveTalk()?tr(' مدة الاتصال ٥ دقائق. فحص الاتصال لا يفتح الميكروفون.','Calls last up to 5 minutes. Connection checks never open the microphone.'):'');
  }
  function prepareSample(reset=true){
    if(reset)clearMeasurements();
    clearRating();
    const phrases=samplePhrases(locale.value);
    result.textContent='';
    sample.textContent=phrases[sampleIndex];
    sample.lang=locale.value;
    nextSample.hidden=phrases.length<2;
    nextSample.textContent=tr('جملة تانية','Next phrase')+' · '+(sampleIndex+1)+' / '+phrases.length;
    if(!reset)updateMeasurements();
  }
  nextSample.onclick=()=>{
    if(session||!test.open||!dialog.open||document.hidden||!owner())return;
    sampleIndex=(sampleIndex+1)%samplePhrases(locale.value).length;
    user.textContent='';
    prepareSample(false);
  };
  async function probe(action){
    if(session||document.hidden||!dialog.open||!test.open||!owner())return;
    clearRating();reportText.hidden=true;
    if(measurementOwner&&measurementOwner!==owner())prepareSample();
    if(!measurements){
      measurementOwner=owner();
      measurements=voiceMeasurements(locale.value,window);
    }
    const s=session={account:owner(),sample:true,lang:locale.value};
    const live=()=>session===s&&dialog.open&&test.open&&!document.hidden&&s.account===owner()&&s.lang===locale.value;
    start.hidden=check.hidden=locale.disabled=barge.disabled=review.disabled=true;
    pause.hidden=false;
    mic.disabled=speaker.disabled=nextSample.disabled=guide.disabled=saveCheck.disabled=true;
    user.textContent=text.textContent=result.textContent='';
    const before=performance.now();
    const listening=action==='listen';
    const trial={action,index:sampleIndex,server:!listening&&useServer()};
    let playbackLocale;
    show('testing',listening?tr('اقرأ الجملة المعروضة…','Read the sentence below…'):tr('بنجرّب السماعة…','Testing playback…'));
    try{
      serverVoice.disabled=true;
      if(trial.server)s.speaker=serverSpeaker(request,live,s.account);
      const heard=s.speaker?await s.speaker.play(sample.textContent):await device.perform(action,locale.value,listening?'':sample.textContent,
        v=>{if(live())user.textContent=v},tag=>{playbackLocale=tag});
      if(!live())return;
      if(listening&&!heard?.trim())throw Error('silence');
      const score=measurements.note({...trial,elapsed:performance.now()-before,heard,playbackLocale});
      if(listening){
        user.textContent=heard;
        const {errors,words}=score;
        const pct=Math.round(errors*100/words)+'%';
        result.textContent=tr('أخطاء الكلمات '+errors+' من '+words+' · '+pct,'Word errors '+errors+' / '+words+' · '+pct);
        if(score.nameMatched!==undefined)result.textContent+=' · '+(score.nameMatched?
          tr('الاسم مطابق','Name matched'):tr('الاسم مش مطابق. راجعه يدويًا.','Name mismatch. Check it manually.'));
        if(score.numberMatched!==undefined)result.textContent+=' · '+(score.numberMatched?
          tr('الرقم مطابق','Number matched'):tr('راجع الرقم يدويًا حتى لو اتكتب بالحروف.','Check the number manually, including numbers written as words.'));
      }else{
        result.textContent=tr('اكتمل التشغيل. لو ما سمعتش الجملة، راجع السماعة.','Playback finished. Check your speaker if you heard nothing.');
        lastPlayback=trial;rating.hidden=false;
      }
      updateMeasurements();
      result.textContent+=' · '+((performance.now()-before)/1000).toFixed(1)+tr(' ث','s');
      if(playbackLocale)result.textContent+=' · '+tr('لغة صوت الجهاز ','Device voice ')+playbackLocale;
      else if(!listening&&!trial.server)result.textContent+=' · '+tr('الجهاز ما حدّدش لهجة الصوت. راجعها بالسماع.','Voice locale not reported. Listen to check the accent.');
      show('idle',tr('انتهى الاختبار. الميكروفون مغلق.','Check finished. Microphone off.'));
    }catch(e){if(live()){
      measurements.note({...trial,elapsed:performance.now()-before,error:e.message||'error'});
      updateMeasurements();lost(s,e);
    }}
    finally{if(session===s)stop()}
  }
  function approve(s,words,restored=false,denied=false){
    show('reviewing',restored?(denied?errors.denied()+' ':'')+tr('رجّعنا المسودة السابقة. راجعها قبل الإرسال.','Previous draft restored. Review it before sending.'):
      tr('راجع رسالتك قبل الإرسال','Review your message before sending'));
    user.textContent=text.textContent='';
    draft.hidden=false;
    edit.lang=s.lang;edit.value=words;
    draft.focus({preventScroll:true});
    draft.scrollIntoView({block:'nearest'});
    return new Promise(resolve=>{
      const done=value=>{
        s.dismiss=null;send.onclick=retry.onclick=edit.oninput=null;
        draft.hidden=true;edit.value='';$('voiceLimit').textContent='';
        resolve(value);
      };
      s.dismiss=()=>done(null);
      retry.onclick=()=>{s.backup=edit.value;done(null)};
      edit.oninput=()=>{
        const tooLong=edit.value.length>edit.maxLength;
        $('voiceLimit').textContent=tooLong?errors.long():'';
        send.disabled=tooLong||!edit.value.trim();
      };
      edit.oninput();
      send.onclick=()=>{edit.oninput();if(!send.disabled&&session===s)done(edit.value.trim())};
    });
  }
  mic.onclick=()=>probe('listen');
  speaker.onclick=()=>probe('speak');
  function languageChange(){
    const language=locale.value.slice(0,2);
    serverOption.hidden=language!=='ar'||!window.AudioContext||!AbortSignal.any;
    if(serverOption.hidden)serverVoice.checked=false;
    review.checked=preferences.get(language)??language==='ar';
    consent();prepareSample();
    user.textContent=text.textContent='';
  }
  locale.onchange=languageChange;
  review.onchange=()=>{preferences.set(locale.value.slice(0,2),review.checked);consent()};
  test.ontoggle=()=>{
    if(!test.open&&session?.sample)stop();
    if(!test.open){prepareSample();if(!session)user.textContent=''}
  };
  function open(){
    $('voiceHeading').textContent=liveTalk()?tr('محادثة صوتية مباشرة','Live voice chat'):tr('محادثة صوتية','Voice chat');
    check.hidden=!liveTalk();
    check.textContent=tr('فحص الاتصال','Check connection');
    check.title=tr('بدون ميكروفون أو استهلاك توكنز','No microphone or tokens needed');
    preferences.clear();barge.checked=serverVoice.checked=false;
    serverOption.querySelector('span').textContent=tr('صوت لورد العربي من الخادم. يقرأ جملة الاختبار أو أول ١٨٠٠ حرف بعد اكتمال الرد.','Lord Arabic voice on the server. Reads the test phrase or the first 1,800 characters after each reply.');
    option.querySelector('span').textContent=tr('اسمح بإرسال مقاطع صوت قصيرة أثناء الرد للمقاطعة بصوتي. لورد لا يحفظ الصوت.','Send short audio clips during replies to interrupt by voice. Lord does not save the audio.');
    $('voicePreview').querySelector('span').textContent=tr('راجع كلامي قبل الإرسال','Review my words before sending');
    edit.setAttribute('aria-label',tr('عدّل الرسالة','Edit voice message'));
    send.textContent=tr('إرسال','Send message');
    retry.textContent=tr('تسجيل من جديد','Try again');
    local.textContent=localSpeechLabel(tr);
    test.querySelector('summary').textContent=tr('اختبر اللهجة والسماعة','Check speech and playback');
    test.querySelector('small').textContent=tr('اقرأ الجملة بعد الضغط على اختبار الميكروفون. القياس يخص الجملة دي فقط. لا نرسل الاختبار للشات ولا نخصم توكنات.','Tap Test microphone, then read the phrase. The score covers this phrase only. No chat submission or token use.');
    const cap=voiceDeviceCapabilities(window);
    const label=cap.route==='ios-bridge'?tr('تطبيق iOS','iOS app'):cap.route==='android-bridge'?tr('تطبيق أندرويد','Android app'):tr('المتصفح','Browser');
    const found=yes=>yes?tr('موجودة','detected'):tr('غير متاحة','unavailable');
    routeInfo.textContent=[label,tr('واجهة التعرف على الكلام ','Speech recognition API ')+found(cap.recognitionApi),
      tr('واجهة تشغيل الصوت ','Playback API ')+found(cap.playbackApi)].join(' · ')+
      tr('. ظهور الواجهة مش ضمان لدعم اللهجة. الإذن بالميكروفون بيكون عند تشغيل الاختبار.','. API availability does not guarantee dialect support. Test microphone to check permissions.');
    const question=tr('سمعت الجملة بوضوح؟','Did you hear the phrase clearly?');
    const prompt=new Option(question,'');prompt.disabled=true;
    rating.setAttribute('aria-label',question);
    rating.replaceChildren(prompt,new Option(tr('واضحة','Clear'),'clear'),new Option(tr('مش واضحة','Unclear'),'unclear'),new Option(tr('ما سمعتش حاجة','Silent'),'silent'));
    mic.textContent=tr('اختبار الميكروفون','Test microphone');
    speaker.textContent=tr('اختبار السماعة','Test speaker');
    saveCheck.textContent=tr('تنزيل قياسات الاختبار بدون الصوت أو النص','Download measurements without audio or transcript');
    selectCheck.textContent=tr('عرض وتحديد التقرير للنسخ','View and select report to copy');
    reportText.setAttribute('aria-label',tr('قياسات اختبار الصوت','Speech test measurements'));
    voicePicker(locale,tr);
    languageChange();
    start.textContent=tr('ابدأ المحادثة','Start voice chat');
    pause.textContent=tr('إيقاف مؤقت','Pause');skip.textContent=tr('قاطع الرد','Interrupt');
    end.textContent=tr('إنهاء','End');pause.hidden=skip.hidden=true;
    show('idle',tr('جاهز لما تكون مستعد','Ready when you are'));
    dialog.showModal();
  }
  check.onclick=async()=>{
    if(session||!liveTalk()||document.hidden||!dialog.open||!owner())return;
    test.open=false;test.hidden=review.disabled=serverVoice.disabled=true;
    const started=performance.now();
    const s=session={id:crypto.randomUUID(),lang:locale.value};
    start.hidden=check.hidden=locale.disabled=barge.disabled=true;
    local.hidden=true;
    try{
      await connect(s);
      if(session!==s)return;
      // Exercise the real audio transport with 100 ms of synthetic silence.
      await control(s,'audio',{audio:btoa('\0'.repeat(4800))});
      if(session===s){
        const seconds=((performance.now()-started)/1000).toFixed(1);
        stop();show('idle',tr('اتصلنا في '+seconds+' ثانية. الميكروفون مغلق.','Live voice connected in '+seconds+'s. Microphone off.'));
      }
    }catch(e){lost(s,e)}
  };
  function listen(s){
    show('listening',tr('بسمعك…','Listening…'));
    // Recognition may finish while the previous reply is still being saved.
    // Hold a single result. Never send a concurrent or stale turn.
    return device.perform('listen',s.lang,'',value=>{
      if(session===s&&s.account===owner())user.textContent=value;
    }).then(words=>({words}),error=>({error}));
  }
  function interrupt(s,byVoice=false){
    if(!s||s!==session||s.interrupt||!s.playing)return;
    s.interrupt=true;s.gate?.(false);s.speaker?.stop();device.stop();
    if(s.connected&&!byVoice)s.cancel=control(s,'interrupt').catch(e=>lost(s,e));
    if(s.connected)s.next=listen(s);
    else show('thinking',tr('أوقفت القراءة. بنكمّل حفظ الرد…','Playback stopped. Finishing this turn…'));
  }
  async function loop(onDevice=false){
    if(session||start.disabled||document.hidden||!dialog.open||!owner()||onDevice&&!canDictate())return;
    test.open=false;test.hidden=review.disabled=true;
    user.textContent=text.textContent='';
    const s=session={account:owner(),lang:locale.value,review:onDevice||review.checked,turn:0,id:!onDevice&&liveTalk()?crypto.randomUUID():undefined};
    if(onDevice){
      s.recording=new AbortController();
      $('voicePreview').hidden=$('voiceInfo').hidden=option.hidden=true;
    }
    const live=()=>session===s&&dialog.open&&!document.hidden&&owner()===s.account;
    start.hidden=check.hidden=true;pause.hidden=false;barge.disabled=locale.disabled=true;
    let silence=0;
    try{
      serverVoice.disabled=true;
      if(useServer())s.speaker=serverSpeaker(request,live,s.account);
      if(s.id){
        const opening=connect(s);
        const monitor=!s.review&&!option.hidden&&barge.checked?monitorPlayback(s,live,async(audio,turn)=>{
          try{
            const result=await control(s,'audio',{audio});
            if(live()&&s.turn===turn&&result.interrupted)interrupt(s,true);
          }catch(e){lost(s,e)}
        },e=>lost(s,e)):null;
        await Promise.all([opening,monitor]);
      }
      while(live()){
        s.turn++;
        const currentThread=thread?.();
        if(onDevice)show('local',localSpeechLabel(tr));
        let {words,error:e}=onDevice?{words:await localDictation({locale:s.lang,tr,signal:s.recording.signal,
          active:()=>live()&&thread?.()===currentThread})}:await (s.next||listen(s));
        s.next=null;
        if(!live())return;
        if(thread?.()!==currentThread)throw Error('stopped');
        const restored=!!s.backup?.trim()&&(onDevice&&!words||e&&['silence','timeout','denied','unavailable','error'].includes(e.message));
        const denied=e?.message==='denied';
        if(restored){words=s.backup;e=null}
        s.backup=null;
        if(onDevice&&!words){show('idle',errors.stopped());return}
        if(e){
          if(e.message==='silence'&&++silence<3){await new Promise(r=>setTimeout(r,500));continue}
          throw e;
        }
        if(!words?.trim())throw Error('silence');
        if(words.length>edit.maxLength&&!s.review)throw Error('long');
        silence=0;
        if(!onDevice&&!restored&&stopTalking(words)){stop();show('idle',errors.stopped());return}
        if(s.review){
          words=await approve(s,words,restored,denied);
          if(!live())return;
          if(thread?.()!==currentThread)throw Error('stopped');
          if(!words)continue;
        }
        user.textContent=words;text.textContent='';
        show('thinking',tr('بفكّر…','Thinking…'));
        let pending='',spoken=Promise.resolve(),audioError,answer='';
        s.interrupt=false;s.cancel=null;
        function enqueue(final=false){
          if(s.speaker&&!final)return;
          while(pending&&!s.interrupt){
            const boundary=/[.!?؟。\n](?:\s|$)/u.exec(pending);
            if(!final&&!boundary&&pending.length<150)break;
            let at=boundary?boundary.index+1:pending.length;
            if(s.speaker)at=pending.length;
            else if(at>180){
              const gap=pending.lastIndexOf(' ',180);
              at=gap>=100?gap:180;
              if(/[\uD800-\uDBFF]/.test(pending[at-1]))at--;
            }
            const phrase=pending.slice(0,at).replace(/[`*_#>]/g,'').trim();
            pending=pending.slice(at).trimStart();
            if(!phrase)continue;
            spoken=spoken.then(async()=>{
              if(!live()||s.interrupt||audioError)return;
              show('speaking',tr('بردّ عليك…','Speaking…'));
              s.playing=true;s.gate?.(true);
              try{if(s.speaker)await s.speaker.play(phrase);else await device.perform('speak',s.lang,phrase)}
              catch(e){if(!s.interrupt)audioError=e}
              finally{s.playing=false;s.gate?.(false)}
            });
          }
        }
        start.disabled=true;
        try{
          await turn(words,delta=>{
            if(!live())return;
            answer+=delta;text.textContent=answer;text.scrollTop=text.scrollHeight;
            pending+=delta;enqueue();
          },s.id);
        }finally{start.disabled=false}
        if(!live())return;
        enqueue(true);
        await spoken;
        if(!live())return;
        if(audioError)throw audioError;
        if(s.connected){
          await s.cancel;
          if(live())await control(s,'end');
        }
        if(!answer.trim())throw Error('error');
        if(onDevice||denied){show('idle',tr('وصل الرد. الميكروفون مغلق.','Reply received. Microphone off.'));return}
        if(!s.next)await new Promise(r=>setTimeout(r,280));
      }
    }catch(e){
      if(live()){stop();show('idle',playbackHint(e.message,tr)||errors[e.message]?.()||explain(e.message)||errors.error())}
    }finally{if(session===s)stop()}
  }
  start.onclick=()=>loop();
  local.onclick=()=>loop(true);
  end.onclick=clear;
  pause.onclick=()=>{stop();show('idle',errors.stopped())};
  skip.onclick=()=>interrupt(session);
  dialog.oncancel=clear;
  dialog.onclose=()=>{if(!dialog.open)clear()};
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open)clear()});
  window.addEventListener('pagehide',clear);
  window.addEventListener('hashchange',clear);
  return {open,clear};
}
