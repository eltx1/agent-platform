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
        if(!Recognition||!tts||!window.SpeechSynthesisUtterance)return finish('unavailable');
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

export function voiceChat({owner,lang,turn,explain}){
  const $=id=>document.getElementById(id);
  const dialog=$('voiceDialog'),status=$('voiceStatus'),user=$('heardText'),text=$('spokenText');
  const start=$('startVoice'),pause=$('pauseVoice'),end=$('endVoice'),skip=$('skipVoice'),locale=$('voiceLocale');
  const tr=(ar,en)=>lang()==='ar'?ar:en;
  const device=speechDevice();
  let session;
  function show(phase,label){
    dialog.dataset.phase=phase;
    status.textContent=label;
    skip.hidden=phase!=='speaking';
  }
  function stop(){
    if(!session)return;
    session=null;
    device.stop();
    start.hidden=false;
    pause.hidden=skip.hidden=true;locale.disabled=false;
  }
  function clear(){
    stop();dialog.close();
    text.textContent=user.textContent=status.textContent='';
  }
  const errors={
    denied:()=>tr('اسمح بالميكروفون والتعرّف على الكلام من الإعدادات.','Allow microphone and speech recognition in Settings.'),
    unavailable:()=>tr('الصوت غير متاح على الجهاز أو باللغة دي. جرّب تغيير اللغة أو تحديث التطبيق.','Speech is unavailable on this device or in this language. Try changing language or updating the app.'),
    silence:()=>tr('ما سمعتش كلام واضح. اضغط للبدء من جديد.','I didn’t catch that. Tap Start to try again.'),
    error:()=>tr('تعذر تشغيل الصوت. راجع اتصالك وخدمات الصوت على جهازك.','Check your connection and the speech services on your device.'),
    timeout:()=>tr('انتهت مهلة الصوت.','Voice session timed out.'),
    stopped:()=>tr('المحادثة متوقفة.','Voice paused.'),
    long:()=>tr('الرسالة طويلة. قسّمها لأجزاء أقصر.','Please split that into shorter messages.')
  };
  function open(){
    $('voiceHeading').textContent=tr('محادثة صوتية','Voice chat');
    $('voiceInfo').textContent=tr('خدمة الصوت على جهازك ممكن تعالج الصوت عبر الإنترنت. بعد كل وقفة بنبعت النص للشات تلقائيًا، وبيتحسب من باقتك.','Your device’s speech service may process audio online. Each pause sends your words to this chat automatically and uses your plan.');
    locale.value=lang()==='ar'?'ar-EG':'en-US';
    locale.setAttribute('aria-label',tr('لغة الصوت','Voice language'));
    start.textContent=tr('ابدأ المحادثة','Start voice chat');
    pause.textContent=tr('إيقاف مؤقت','Pause');skip.textContent=tr('قاطع الرد','Interrupt');
    end.textContent=tr('إنهاء','End');pause.hidden=skip.hidden=true;
    show('idle',tr('جاهز لما تكون مستعد','Ready when you are'));
    dialog.showModal();
  }
  async function loop(){
    if(session||document.hidden)return;
    const s=session={account:owner(),lang:locale.value};
    const live=()=>session===s&&dialog.open&&!document.hidden&&owner()===s.account;
    start.hidden=true;pause.hidden=false;locale.disabled=true;
    let silence=0;
    try{
      while(live()){
        show('listening',tr('بسمعك…','Listening…'));
        let words;
        try{words=await device.perform('listen',s.lang,'',value=>{if(live())user.textContent=value})}
        catch(e){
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
        s.interrupt=false;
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
              try{await device.perform('speak',s.lang,phrase)}
              catch(e){if(!s.interrupt)audioError=e}
            });
          }
        }
        start.disabled=true;
        try{
          await turn(words,delta=>{
            if(!live())return;
            answer+=delta;text.textContent=answer;text.scrollTop=text.scrollHeight;
            pending+=delta;enqueue();
          });
        }finally{start.disabled=false}
        if(!live())return;
        enqueue(true);
        await spoken;
        if(audioError)throw audioError;
        if(!answer.trim())throw Error('error');
        await new Promise(r=>setTimeout(r,280));
      }
    }catch(e){
      if(live()){stop();show('idle',errors[e.message]?.()||explain(e.message)||errors.error())}
    }finally{if(session===s)stop()}
  }
  start.onclick=loop;
  end.onclick=clear;
  pause.onclick=()=>{stop();show('idle',errors.stopped())};
  skip.onclick=()=>{
    if(!session)return;
    session.interrupt=true;device.stop();
    show('thinking',tr('أوقفت القراءة. بنكمّل حفظ الرد…','Playback stopped. Finishing this turn…'));
  };
  dialog.oncancel=clear;
  dialog.onclose=()=>{if(!dialog.open)clear()};
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&dialog.open)clear()});
  window.addEventListener('pagehide',clear);
  window.addEventListener('hashchange',clear);
  return {open,clear};
}
