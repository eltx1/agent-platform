// noVNC also accepts a binary channel. Use a single outstanding poll and
// serialized input, and never replay keys after an ambiguous write failure.
function httpsViewer(proof){
  const controller=new AbortController();
  // Keep input below the reverse proxy's in-memory client body buffer.
  const inputChunk=4096;
  const pending=[];
  let session=null,readSeq=0,writeSeq=0,size=0,sending=false;
  class ViewerChannel {
    readyState=0;binaryType='arraybuffer';protocol='binary';
    onopen=null;onmessage=null;onerror=null;onclose=null;
    send(data){
      if(channel.readyState!==1||!data.byteLength)return;
      if(size+data.byteLength>262144||pending.length>=2048)return finish(false);
      // noVNC immediately reuses the underlying send buffer.
      const bytes=data instanceof Uint8Array?data.slice():new Uint8Array(data).slice();
      size+=bytes.byteLength;
      for(let i=0;i<bytes.length;i+=inputChunk)pending.push(bytes.subarray(i,i+inputChunk));
      if(!sending)flush().catch(()=>finish(false));
    }
    close(){finish(true)}
    start(){receive().catch(()=>finish(false))}
  }
  const channel=new ViewerChannel();
  async function post(action,seq,body){
    const headers={'Content-Type':'application/octet-stream','X-Lord-View':session||proof};
    if(seq!==undefined)headers['X-Lord-Seq']=String(seq);
    const closing=action==='close';
    const timer=closing?null:setTimeout(()=>finish(false),20000);
    try{
      const response=await fetch('/api/browser/view/'+action,{
        method:'POST',mode:'same-origin',credentials:'same-origin',redirect:'error',cache:'no-store',
        headers,body,keepalive:closing,signal:closing?undefined:controller.signal
      });
      if(response.status!==200)throw Error('Viewer unavailable');
      if(action==='read'){
        if(Number(response.headers.get('Content-Length'))>524288)throw Error('Frame limit');
        const data=await response.arrayBuffer();
        if(data.byteLength>524288)throw Error('Frame limit');
        return data;
      }
      return response.headers.get('X-Lord-View');
    }finally{clearTimeout(timer)}
  }
  function finish(clean){
    if(channel.readyState===3)return;
    channel.readyState=3;
    controller.abort();
    pending.length=0;
    if(session)post('close').catch(()=>{});
    session=null;
    queueMicrotask(()=>channel.onclose?.({wasClean:clean,code:clean?1000:1006,reason:''}));
  }
  async function receive(){
    const key=await post('open');
    if(controller.signal.aborted)return;
    if(!/^[a-f0-9]{64}$/.test(key||'')||key===proof)throw Error('Invalid viewer');
    session=key;
    channel.readyState=1;
    channel.onopen?.();
    while(channel.readyState===1){
      const data=await post('read',readSeq++);
      if(channel.readyState===1&&data.byteLength)channel.onmessage?.({data});
    }
  }
  async function flush(){
    sending=true;
    while(pending.length&&channel.readyState===1){
      const batch=pending.shift();
      let body=batch;
      if(pending.length&&batch.length+pending[0].length<=inputChunk){
        const buffer=new Uint8Array(Math.min(size,inputChunk));
        buffer.set(batch);
        let n=batch.length;
        while(pending.length&&n+pending[0].length<=buffer.length){
          const part=pending.shift();
          buffer.set(part,n);n+=part.length;
        }
        body=buffer.subarray(0,n);
      }
      await post('write',writeSeq++,body);
      size-=body.length;
    }
    sending=false;
  }
  return channel;
}

export function privateBrowser({request,language,owner}){
  const el=id=>document.getElementById(id);
  const dialog=el('privateBrowser'),screen=el('privateScreen'),status=el('privateStatus');
  const button=el('openBrowser'),controls=dialog.querySelectorAll('[data-action]');
  const clock=document.createElement('p');
  clock.setAttribute('role','timer');
  clock.id='privateTime';
  clock.hidden=true;
  status.after(clock);
  const copy=(ar,en)=>language()==='ar'?ar:en;
  const message=(ar,en)=>{status.textContent=copy(ar,en)};
  let view=null,channel=null,connected=false,generation=0,busy=false,currentOwner,binding,timer,opening;
  function buttons(){
    button.disabled=busy;
    for(const b of controls){
      b.disabled=busy||!binding||(b.dataset.action==='private'&&Boolean(view));
      if(b.dataset.action==='extend')b.hidden=!connected;
    }
  }
  function disconnect(){
    generation++;
    clearTimeout(opening);
    clearInterval(timer);
    clock.hidden=true;
    clock.textContent='';
    const active=view,transport=channel;
    view=null;channel=null;connected=false;
    try{active?.disconnect()}finally{transport?.close();screen.replaceChildren();buttons()}
  }
  function closed(){
    disconnect();
    message('الشاشة اتقفلت. راجع الحالة قبل المتابعة.','Viewer closed. Check the current status before continuing.');
  }
  function showLease(remainingMs){
    if(!Number.isFinite(remainingMs)||remainingMs<=0)throw Error('session_expired');
    clearInterval(timer);
    const expires=Date.now()+Math.min(300000,remainingMs);
    const tick=()=>{
      const left=Math.ceil((expires-Date.now())/1000);
      if(left<=0)return closed();
      const time=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
      clock.textContent=copy('الوقت المتبقي ','Time left ')+time;
      clock.hidden=false;
    };
    timer=setInterval(tick,1000);
    tick();
  }
  function approve(action){
    if(action==='erase')return confirm(copy(
      'تمسح كل جلسات المتصفح والكوكيز وبيانات المواقع على لورد؟ دي خطوة نهائية. التنزيلات والمهام وأذونات المواقع الخارجية هتفضل موجودة.',
      'Permanently delete this browser profile, cookies and site data? Downloads, tasks and external account authorizations are kept.'));
    if(action==='resume')return confirm(copy(
      'قفلت صفحات كلمات المرور والبيانات الحساسة؟ بعد استئناف الإيجنت هيقدر يستخدم الحسابات المفتوحة.',
      'Have you closed sensitive tabs and password forms? Resuming gives the agent access to signed-in accounts.'));
    return true;
  }
  async function change(action){
    if(busy||!dialog.open||!binding||!owner()||owner()!==currentOwner||!approve(action))return;
    if(action==='extend'&&!connected)return;
    busy=true;
    if(action!=='status'&&action!=='extend')disconnect();
    const id=generation,sessionBinding=binding;
    const active=()=>id===generation&&currentOwner===owner()&&binding===sessionBinding&&dialog.open;
    buttons();
    message('لحظة…','Please wait…');
    try{
      // Load the authenticated viewer before starting the short, single-use
      // ticket. A slow first module download must not consume its lifetime.
      const RFB=action==='private'?(await import('/viewer/core/rfb.js')).default:null;
      if(!active())return;
      const result=await request('/api/browser',{action,binding});
      if(!active())return;
      if(action==='private'){
        if(!result.paused||result.mode!=='private'||!/^[a-f0-9]{64}$/.test(result.proof||''))throw Error();
        showLease(result.remainingMs);
        function attach(fallback){
          if(!active())return;
          screen.replaceChildren();
          channel=fallback?httpsViewer(result.proof):null;
          const options=fallback?{shared:false}:{shared:false,wsProtocols:['binary','lord-view-'+result.proof]};
          const client=new RFB(screen,channel||'wss://'+location.host+'/api/browser/view',options);
          view=client;
          client.scaleViewport=true;
          // Some networks silently drop upgrades. End this attempt well
          // before the single-use ticket expires. Never replay a live session.
          opening=setTimeout(()=>{
            if(!active()||view!==client||connected)return;
            if(fallback)return closed();
            view=null;
            try{client.disconnect();attach(true)}catch{closed()}
          },fallback?25000:10000);
          client.addEventListener('connect',()=>{
            if(!active()||view!==client)return;
            clearTimeout(opening);
            connected=true;buttons();
            message('الإيجنت موقوف. سجّل الدخول هنا واقفل صفحات البيانات الحساسة قبل الاستئناف.',
              'Agent stopped. Sign in here and close sensitive tabs before resuming.');
          });
          client.addEventListener('disconnect',()=>{
            if(!active()||view!==client)return;
            clearTimeout(opening);
            view=null;
            // Only a failed initial handshake can use the same unspent ticket.
            // Never reconnect to a desktop after user input could have begun.
            if(!fallback&&!connected){
              try{attach(true)}catch{closed()}
            }else closed();
          });
          channel?.start();
        }
        try{attach(false)}catch{attach(true)}
      }else if(view&&result.mode==='private'&&result.paused){
        showLease(result.remainingMs);
        message('الإيجنت موقوف. راجع الوقت المتبقي.','Agent paused. Check the remaining time.');
      }else{
        if(view)disconnect();
        if(result.mode==='busy')message('البيئة مشغولة. راجع الحالة بعد لحظات.','Environment busy. Check again shortly.');
        else if(result.paused)message(action==='erase'?'اتمسح ملف المتصفح. الإيجنت موقوف.':'الإيجنت موقوف لحد ما تستأنفه.',
          action==='erase'?'Browser profile deleted. Agent paused.':'Agent paused until you resume it.');
        else message('الإيجنت متاح. هيفتح بيئتك عند تشغيل مهمة.','Agent available. Your environment starts on demand.');
      }
    }catch(error){
      if(active()){
        disconnect();
        if(error.message==='login'){
          binding=null;
          button.hidden=true;
          message('الجلسة اتغيّرت. حدّث الصفحة وراجع الحساب المفتوح.','Session changed. Refresh the page and check the current account.');
        }else message('تعذّر تأكيد الحالة. ما تكتبش بيانات دخول. راجع الحالة بعد انتهاء المهمة.',
          'Status unavailable. Do not enter credentials. Check again after the running task finishes.');
      }
    }finally{
      busy=false;
      buttons();
    }
  }
  function close(){
    disconnect();
    dialog.close();
  }
  dialog.addEventListener('close',()=>{if(!dialog.open)disconnect()});
  window.addEventListener('pagehide',()=>{if(dialog.open)close()});
  el('closeBrowser').onclick=close;
  button.onclick=()=>{currentOwner=owner();dialog.showModal();change('status')};
  for(const b of controls)b.onclick=()=>change(b.dataset.action);
  return state=>{
    const next=state.privateBrowser&&state.user&&state.browserBinding;
    if(dialog.open&&(!next||owner()!==currentOwner||binding!==next))close();
    binding=next;
    button.hidden=!binding;
    button.textContent=copy('المتصفح','Browser');
    el('privateTitle').textContent=copy('متصفحك الخاص','Your browser');
    el('closeBrowser').textContent=copy('إغلاق','Close');
    el('privateInfo').textContent=copy(
      'الدخول الخاص بيوقف الإيجنت. الشاشة والكتابة بتمر عبر خادم لورد. جدّد الجلسة قبل نهاية ٥ دقائق، بحد أقصى ١٥ دقيقة. إغلاق الشاشة ما بيستأنفش الإيجنت.',
      'Private sign-in stops the agent. Screen and keyboard data pass through the Lord server. Renew within 5 minutes, up to 15 minutes total. Closing the viewer keeps the agent paused.');
    for(const b of controls)b.textContent=copy(b.dataset.ar,b.dataset.en);
    buttons();
  };
}
