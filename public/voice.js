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
export function voiceChoices(client){
  // Older wrappers hardcode en-US for every tag other than ar-EG.
  const version=Number(/(?:^|\s)LordVoice\/(\d+)(?:\s|$)/.exec(client.navigator?.userAgent||'')?.[1]);
  const limited=(client.LordSpeech||client.webkit?.messageHandlers?.LordSpeech)&&!(version>=2);
  return speechLocales.filter(([id])=>!limited||id==='ar-EG'||id==='en-US');
}
export function voicePicker(select,tr,previous){
  select.replaceChildren(...voiceChoices(window).map(([tag,label])=>new Option(label,tag)));
  select.setAttribute('aria-label',tr('لغة الصوت','Voice language'));
  select.value=previous||tr('ar-EG','en-US');
  if(!select.value)select.value=tr('ar-EG','en-US');
}
// Normalize recognition spelling variants only for local controls and scoring.
// Submitted utterances and direction drafts always retain their original text.
export function speechKey(text){
  return text.normalize('NFKC').toLowerCase().replace(/[’]/gu,"'")
    .replace(/[\u0640\u064b-\u065f\u0670]/gu,'').replace(/[أإآٱ]/gu,'ا').replace(/ى/gu,'ي')
    .replace(/[٠-٩]/gu,d=>String(d.charCodeAt(0)-1632))
    .replace(/[^\p{L}\p{N}']+/gu,' ').trim();
}
export function stopTalking(text,short=false){
  const key=speechKey(text);
  return /^(?:(?:please )?(?:stop listening|pause voice|stop talking|end (?:the )?(?:call|voice chat))|(?:يا لورد )?(?:وقف|اوقف|وقفي|اوقفي|اقفل|اقفلي|انهي) (?:الصوت|المكالم[هة]|المحادث[هة] الصوتي[هة]|الاستماع))$/u.test(key)||
    short&&/^(?:stop|توقف[ي]?|وقف[ي]?|كفاي[هة](?: كد[هة])?|(?:بس|خلاص) كد[هة])$/u.test(key);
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

// Each invocation owns the microphone OR playback. Late events from a stopped
// session cannot submit another message or turn the microphone back on.
let activeSpeech;
export function speechDevice(){
  const android=window.LordSpeech,ios=window.webkit?.messageHandlers?.LordSpeech;
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  const tts=window.speechSynthesis;
  let cancel;
  function stop(){cancel?.();cancel=null}
  function perform(action,lang,text='',interim=()=>{}){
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
                finish(d.event,d.text);
              }catch{finish('error')}
            };
            send(packet);
          }else send(packet).then(d=>finish(d.event,d.text),()=>finish('error'));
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
              started=true;detach();line.voice=voice;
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
async function monitorPlayback(s,live,submit){
  const ctx=new AudioContext({sampleRate:24000});
  let stream,node;
  const release=()=>{
    node?.disconnect();
    stream?.getTracks().forEach(t=>t.stop());
    if(ctx.state!=='closed')ctx.close().catch(()=>{});
  };
  s.release=release;
  try{
    if(ctx.sampleRate!==24000)throw Error();
    await ctx.resume();
    if(!live())return release();
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,channelCount:1}});
    if(!live())return release();
    const enable=active=>stream.getAudioTracks().forEach(track=>{track.enabled=active});
    enable(false);
    await ctx.audioWorklet.addModule('/voice-pcm.js');
    if(!live())return release();
    node=new AudioWorkletNode(ctx,'talk-frames',{numberOfInputs:1,numberOfOutputs:0});
    ctx.createMediaStreamSource(stream).connect(node);
    s.gate=active=>{enable(active);node.port.postMessage(active)};
    let sending=false;
    node.port.onmessage=async({data})=>{
      if(!live()||!s.playing||s.interrupt||sending)return;
      const turn=s.turn;
      sending=true;
      try{await submit(btoa(String.fromCharCode(...new Uint8Array(data))),turn)}
      finally{sending=false}
    };
  }catch{release();throw Error('monitor')}
}

export function voiceChat({owner,lang,turn,explain,liveTalk,request,thread}){
  const $=id=>document.getElementById(id);
  const dialog=$('voiceDialog'),status=$('voiceStatus'),user=$('heardText'),text=$('spokenText');
  const start=$('startVoice'),pause=$('pauseVoice'),end=$('endVoice'),skip=$('skipVoice'),locale=$('voiceLocale');
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  const device=speechDevice();
  const check=$('checkVoice'),option=$('bargeOption'),barge=$('bargeVoice');
  const review=$('voiceReview'),draft=$('voiceDraft'),edit=$('voiceEdit'),send=$('voiceSend'),retry=$('voiceRetry');
  const test=$('voiceTest'),sample=$('testPhrase'),result=$('sampleResult'),mic=$('sampleMic'),speaker=$('sampleSpeaker');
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
  }
  function stop(){
    if(!session)return;
    const s=session;
    session=null;
    s.dismiss?.();
    clearInterval(s.pulse);
    s.release?.();
    device.stop();
    if(s.connected||s.connecting)closing=control(s,'close').catch(()=>{});
    check.hidden=!liveTalk();
    test.hidden=mic.disabled=speaker.disabled=review.disabled=barge.disabled=false;
    if(s.sample&&dialog.dataset.phase==='testing')show('idle',errors.stopped());
    start.hidden=false;
    pause.hidden=skip.hidden=true;locale.disabled=false;
  }
  function clear(){
    stop();dialog.close();
    test.open=false;
    text.textContent=user.textContent=status.textContent=result.textContent=edit.value='';
  }
  const errors={
    talk_offline:()=>tr('تعذر الاتصال بالصوت المباشر. افحص الاتصال قبل البدء.','Live voice is unavailable. Check the connection before starting.'),
    talk_busy:()=>tr('مساحة العمل مشغولة أو المكالمة انتهت. جرّب بعد لحظات.','The workspace is busy or the call ended. Try again shortly.'),
    monitor:()=>tr('تعذّر تشغيل المقاطعة الصوتية. ألغِ الاختيار واستخدم زر المقاطعة.','Voice interruption is unavailable. Uncheck it to use the Interrupt button.'),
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
  function prepareSample(){
    result.textContent='';
    sample.textContent=speechLocales.find(([key])=>key===locale.value)[2];
  }
  async function probe(action){
    if(session||document.hidden||!dialog.open||!test.open||!owner())return;
    const s=session={account:owner(),sample:true};
    const live=()=>session===s&&dialog.open&&test.open&&!document.hidden&&s.account===owner();
    start.hidden=check.hidden=locale.disabled=barge.disabled=review.disabled=true;
    pause.hidden=false;
    mic.disabled=speaker.disabled=true;
    user.textContent=text.textContent=result.textContent='';
    const before=performance.now();
    const listening=action==='listen';
    show('testing',listening?tr('اقرأ الجملة المعروضة…','Read the sentence below…'):tr('بنجرّب السماعة…','Testing playback…'));
    try{
      const heard=await device.perform(action,locale.value,listening?'':sample.textContent,v=>{if(live())user.textContent=v});
      if(!live())return;
      if(listening){
        if(!heard?.trim())throw Error('silence');
        user.textContent=heard;
        const {errors,words}=phraseScore(sample.textContent,heard);
        const pct=Math.round(errors*100/words)+'%';
        result.textContent=tr('أخطاء الكلمات '+errors+' من '+words+' · '+pct,'Word errors '+errors+' / '+words+' · '+pct);
      }else result.textContent=tr('اكتمل التشغيل. لو ما سمعتش الجملة، راجع السماعة.','Playback finished. Check your speaker if you heard nothing.');
      result.textContent+=' · '+((performance.now()-before)/1000).toFixed(1)+tr(' ث','s');
      show('idle',tr('انتهى الاختبار. الميكروفون مغلق.','Check finished. Microphone off.'));
    }catch(e){if(live())lost(s,e)}
    finally{if(session===s)stop()}
  }
  function approve(s,words){
    show('reviewing',tr('راجع رسالتك قبل الإرسال','Review your message before sending'));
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
      retry.onclick=()=>done(null);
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
    review.checked=preferences.get(language)??language==='ar';
    consent();prepareSample();
    user.textContent=text.textContent='';
  }
  locale.onchange=languageChange;
  review.onchange=()=>{preferences.set(locale.value.slice(0,2),review.checked);consent()};
  test.ontoggle=()=>{
    if(!test.open&&session?.sample)stop();
    if(!test.open){result.textContent='';if(!session)user.textContent=''}
  };
  function open(){
    $('voiceHeading').textContent=liveTalk()?tr('محادثة صوتية مباشرة','Live voice chat'):tr('محادثة صوتية','Voice chat');
    check.hidden=!liveTalk();
    check.textContent=tr('فحص الاتصال','Check connection');
    check.title=tr('بدون ميكروفون أو استهلاك توكنز','No microphone or tokens needed');
    preferences.clear();barge.checked=false;
    option.querySelector('span').textContent=tr('اسمح بإرسال مقاطع صوت قصيرة أثناء الرد للمقاطعة بصوتي. لورد لا يحفظ الصوت.','Send short audio clips during replies to interrupt by voice. Lord does not save the audio.');
    $('voicePreview').querySelector('span').textContent=tr('راجع كلامي قبل الإرسال','Review my words before sending');
    edit.setAttribute('aria-label',tr('عدّل الرسالة','Edit voice message'));
    send.textContent=tr('إرسال','Send message');
    retry.textContent=tr('تسجيل من جديد','Try again');
    test.querySelector('summary').textContent=tr('اختبر اللهجة والسماعة','Check speech and playback');
    test.querySelector('small').textContent=tr('اقرأ الجملة بعد الضغط على اختبار الميكروفون. القياس يخص الجملة دي فقط. لا نرسل الاختبار للشات ولا نخصم توكنات.','Tap Test microphone, then read the phrase. The score covers this phrase only. No chat submission or token use.');
    mic.textContent=tr('اختبار الميكروفون','Test microphone');
    speaker.textContent=tr('اختبار السماعة','Test speaker');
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
    test.open=false;test.hidden=review.disabled=true;
    const started=performance.now();
    const s=session={id:crypto.randomUUID(),lang:locale.value};
    start.hidden=check.hidden=locale.disabled=barge.disabled=true;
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
    s.interrupt=true;s.gate?.(false);device.stop();
    if(s.connected&&!byVoice)s.cancel=control(s,'interrupt').catch(e=>lost(s,e));
    if(s.connected)s.next=listen(s);
    else show('thinking',tr('أوقفت القراءة. بنكمّل حفظ الرد…','Playback stopped. Finishing this turn…'));
  }
  async function loop(){
    if(session||document.hidden||!dialog.open||!owner())return;
    test.open=false;test.hidden=review.disabled=true;
    user.textContent=text.textContent='';
    const s=session={account:owner(),lang:locale.value,review:review.checked,turn:0,id:liveTalk()?crypto.randomUUID():undefined};
    const live=()=>session===s&&dialog.open&&!document.hidden&&owner()===s.account;
    start.hidden=check.hidden=true;pause.hidden=false;barge.disabled=locale.disabled=true;
    let silence=0;
    try{
      if(s.id){
        const opening=connect(s);
        const monitor=!s.review&&!option.hidden&&barge.checked?monitorPlayback(s,live,async(audio,turn)=>{
          try{
            const result=await control(s,'audio',{audio});
            if(live()&&s.turn===turn&&result.interrupted)interrupt(s,true);
          }catch(e){lost(s,e)}
        }):null;
        await Promise.all([opening,monitor]);
      }
      while(live()){
        s.turn++;
        const currentThread=thread?.();
        let {words,error:e}=await (s.next||listen(s));
        s.next=null;
        if(e){
          if(e.message==='silence'&&++silence<3){await new Promise(r=>setTimeout(r,500));continue}
          throw e;
        }
        if(!live())return;
        if(!words?.trim())throw Error('silence');
        if(words.length>edit.maxLength&&!s.review)throw Error('long');
        silence=0;
        if(stopTalking(words)){stop();show('idle',errors.stopped());return}
        if(s.review){
          words=await approve(s,words);
          if(!live())return;
          if(!words)continue;
        }
        if(thread?.()!==currentThread)throw Error('stopped');
        user.textContent=words;text.textContent='';
        show('thinking',tr('بفكّر…','Thinking…'));
        let pending='',spoken=Promise.resolve(),audioError,answer='';
        s.interrupt=false;s.cancel=null;
        function enqueue(final=false){
          while(pending&&!s.interrupt){
            const boundary=/[.!?؟。\n](?:\s|$)/u.exec(pending);
            if(!final&&!boundary&&pending.length<150)break;
            let at=boundary?boundary.index+1:pending.length;
            if(at>180){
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
              try{await device.perform('speak',s.lang,phrase)}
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
        if(!s.next)await new Promise(r=>setTimeout(r,280));
      }
    }catch(e){
      if(live()){stop();show('idle',playbackHint(e.message,tr)||errors[e.message]?.()||explain(e.message)||errors.error())}
    }finally{if(session===s)stop()}
  }
  start.onclick=loop;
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
