// Each invocation owns the microphone OR playback. Late events from a stopped
// session cannot submit another message or turn the microphone back on.
export function speechDevice(){
  const android=window.LordSpeech,ios=window.webkit?.messageHandlers?.LordSpeech;
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  const tts=window.speechSynthesis;
  let cancel;
  function stop(){cancel?.();cancel=null}
  function perform(action,lang,text='',interim=()=>{}){
    stop();
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID();
      let done=false,cleanup=()=>{};
      const finish=(event,value='')=>{
        if(done)return;
        done=true;clearTimeout(timer);cancel=null;cleanup();
        if(event==='done')resolve(value);else reject(Error(event));
      };
      const timer=setTimeout(()=>finish('timeout'),action==='speak'?60000:55000);
      cancel=()=>finish('stopped');
      try{
        if(android||ios){
          const send=data=>android?android.postMessage(JSON.stringify(data)):ios.postMessage(data);
          const packet={id,action,lang,text};
          cleanup=()=>{
            if(android)android.onmessage=null;
            try{send({id,action:'stop'})?.catch(()=>{})}catch{}
          };
          if(android){
            android.onmessage=e=>{
              try{const d=JSON.parse(e.data);if(d.id===id)finish(d.event,d.text)}catch{finish('error')}
            };
            send(packet);
          }else send(packet).then(d=>finish(d.event,d.text),()=>finish('error'));
          return;
        }
        if(action==='speak'?(!tts||!window.SpeechSynthesisUtterance):!Recognition)return finish('unavailable');
        if(action==='speak'){
          const line=new SpeechSynthesisUtterance(text);
          line.lang=lang;
          const voice=tts.getVoices().find(v=>v.lang===lang)||tts.getVoices().find(v=>v.lang.split('-')[0]===lang.split('-')[0]);
          if(voice)line.voice=voice;
          line.onend=()=>finish('done');
          line.onerror=()=>finish('error');
          cleanup=()=>{line.onend=line.onerror=null;tts.cancel()};
          tts.speak(line);
        }else{
          const mic=new Recognition();
          mic.lang=lang;mic.continuous=false;mic.interimResults=true;
          mic.onresult=e=>{
            let value='';
            for(const item of Array.from(e.results))value+=item[0].transcript;
            if(e.results[e.results.length-1].isFinal)finish(value.trim()?'done':'silence',value.trim());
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
    await ctx.audioWorklet.addModule('/voice-pcm.js');
    if(!live())return release();
    node=new AudioWorkletNode(ctx,'talk-frames',{numberOfInputs:1,numberOfOutputs:0});
    ctx.createMediaStreamSource(stream).connect(node);
    s.gate=active=>node.port.postMessage(active);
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
  const control=(s,op,extra={})=>request('/api/talk',{op,callId:s.id,...extra});
  let session,closing;
  function lost(s,e){
    if(session!==s)return;
    stop();show('idle',errors[e.message]?.()||errors.talk_offline());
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
    clearInterval(s.pulse);
    s.release?.();
    device.stop();
    if(s.connected||s.connecting)closing=control(s,'close').catch(()=>{});
    check.hidden=!liveTalk();barge.disabled=false;
    start.hidden=false;
    pause.hidden=skip.hidden=true;locale.disabled=false;
  }
  function clear(){
    stop();dialog.close();
    text.textContent=user.textContent=status.textContent='';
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
  function open(){
    $('voiceHeading').textContent=liveTalk()?tr('محادثة صوتية مباشرة','Live voice chat'):tr('محادثة صوتية','Voice chat');
    check.hidden=!liveTalk();
    check.textContent=tr('فحص الاتصال','Check connection');
    check.title=tr('بدون ميكروفون أو استهلاك توكنز','No microphone or tokens needed');
    barge.checked=false;
    option.hidden=!(liveTalk()&&!window.LordSpeech&&!window.webkit?.messageHandlers?.LordSpeech&&
      window.AudioWorkletNode&&window.AudioContext&&navigator.mediaDevices?.getUserMedia);
    option.querySelector('span').textContent=tr('اسمح بإرسال مقاطع صوت قصيرة أثناء الرد للمقاطعة بصوتي. لورد لا يحفظ الصوت.','Send short audio clips during replies to interrupt by voice. Lord does not save the audio.');
    $('voiceInfo').textContent=tr('خدمة الصوت على جهازك ممكن تعالج الصوت عبر الإنترنت. بعد كل وقفة بنبعت النص للشات تلقائيًا، وبيتحسب من باقتك.','Your device’s speech service may process audio online. Each pause sends your words to this chat automatically and uses your plan.');
    if(liveTalk())$('voiceInfo').textContent+=tr(' مدة الاتصال ٥ دقائق. فحص الاتصال لا يفتح الميكروفون.',' Calls last up to 5 minutes. Connection checks never open the microphone.');
    locale.value=lang()==='ar'?'ar-EG':'en-US';
    locale.setAttribute('aria-label',tr('لغة الصوت','Voice language'));
    start.textContent=tr('ابدأ المحادثة','Start voice chat');
    pause.textContent=tr('إيقاف مؤقت','Pause');skip.textContent=tr('قاطع الرد','Interrupt');
    end.textContent=tr('إنهاء','End');pause.hidden=skip.hidden=true;
    show('idle',tr('جاهز لما تكون مستعد','Ready when you are'));
    dialog.showModal();
  }
  check.onclick=async()=>{
    if(session||!liveTalk()||document.hidden)return;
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
    if(session||document.hidden)return;
    const s=session={account:owner(),lang:locale.value,turn:0,id:liveTalk()?crypto.randomUUID():undefined};
    const live=()=>session===s&&dialog.open&&!document.hidden&&owner()===s.account;
    start.hidden=check.hidden=true;pause.hidden=false;barge.disabled=locale.disabled=true;
    let silence=0;
    try{
      if(s.id){
        const opening=connect(s);
        const monitor=!option.hidden&&barge.checked?monitorPlayback(s,live,async(audio,turn)=>{
          try{
            const result=await control(s,'audio',{audio});
            if(live()&&s.turn===turn&&result.interrupted)interrupt(s,true);
          }catch(e){lost(s,e)}
        }):null;
        await Promise.all([opening,monitor]);
      }
      while(live()){
        s.turn++;
        const {words,error:e}=await (s.next||listen(s));
        s.next=null;
        if(e){
          if(e.message==='silence'&&++silence<3){await new Promise(r=>setTimeout(r,500));continue}
          throw e;
        }
        if(!live())return;
        if(!words?.trim())throw Error('silence');
        if(words.length>2000)throw Error('long');
        silence=0;
        user.textContent=words;text.textContent='';
        show('thinking',tr('بفكّر…','Thinking…'));
        let pending='',spoken=Promise.resolve(),audioError,answer='';
        s.interrupt=false;s.cancel=null;
        function enqueue(final=false){
          while(pending&&!s.interrupt){
            const boundary=/[.!?؟。\n](?:\s|$)/u.exec(pending);
            if(!final&&!boundary&&pending.length<150)break;
            let at=boundary?boundary.index+1:pending.length;
            if(at>180)at=Math.max(100,pending.lastIndexOf(' ',180));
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
      if(live()){stop();show('idle',errors[e.message]?.()||explain(e.message)||errors.error())}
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
