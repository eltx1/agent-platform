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

// A touch keyboard without an editable element, local text buffer or clipboard.
// Each tap goes to this connection only. A site can own the focused field, so
// never auto-type an address or paste a string after the Ctrl+L shortcut.
function touchControls(screen,client,copy,active,onError){
  const root=document.createElement('div'),bar=document.createElement('div'),pad=document.createElement('div');
  const id='privateKeys';
  bar.className='browser-controls';
  pad.id=id;
  pad.hidden=true;
  pad.dir='ltr';
  pad.setAttribute('role','group');
  pad.setAttribute('aria-label',copy('لوحة مفاتيح المتصفح','Browser keyboard'));
  root.append(bar,pad);
  screen.after(root);
  // The desktop is 1280×800. Keep its keys near the picture on tall phones.
  const maxHeight=screen.style.maxHeight;
  screen.style.maxHeight='min(55vw,62dvh)';
  let arabic=false,shift=false,symbols=false;
  function button(parent,label,fn){
    const b=document.createElement('button');
    b.type='button';
    b.textContent=label;
    b.onclick=()=>{
      if(!b.isConnected||!active())return;
      try{fn()}catch{onError()}
    };
    parent.append(b);
    return b;
  }
  const keyboard=button(bar,copy('لوحة المفاتيح','Keyboard'),()=>{
    pad.hidden=!pad.hidden;
    pad.style.display=pad.hidden?'none':'grid';
    keyboard.setAttribute('aria-expanded',String(!pad.hidden));
    if(!pad.hidden){
      draw();
      pad.scrollIntoView({block:'nearest'});
    }
  });
  keyboard.setAttribute('aria-controls',id);
  keyboard.setAttribute('aria-expanded','false');
  button(bar,copy('شريط العنوان','Address bar'),()=>{
    client.sendKey(0xffe3,'ControlLeft',true);
    try{client.sendKey(0x6c,'KeyL')}finally{client.sendKey(0xffe3,'ControlLeft',false)}
    if(pad.hidden)client.focus({preventScroll:true});
  });
  // Keep the agent desktop at its native resolution. Panning changes
  // only the local viewport, never the remote window or browser zoom.
  const zoom=button(bar,copy('تكبير','Enlarge'),()=>{
    const enlarged=client.scaleViewport===true;
    client.scaleViewport=!enlarged;
    client.clipViewport=enlarged;
    client.dragViewport=enlarged;
    pan.hidden=!enlarged;
    pan.setAttribute('aria-pressed',String(enlarged));
    pan.textContent=copy('تحريك الشاشة','Pan screen');
    zoom.textContent=enlarged?copy('ملاءمة الشاشة','Fit screen'):copy('تكبير','Enlarge');
    zoom.setAttribute('aria-pressed',String(enlarged));
    screen.style.maxHeight=enlarged?'55dvh':'min(55vw,62dvh)';
  });
  zoom.setAttribute('aria-pressed','false');
  const pan=button(bar,copy('تحريك الشاشة','Pan screen'),()=>{
    if(client.scaleViewport)return;
    client.dragViewport=!client.dragViewport;
    pan.setAttribute('aria-pressed',String(client.dragViewport));
  });
  pan.hidden=true;
  function key(label,fn,span=1){
    const b=button(pad,label,fn);
    Object.assign(b.style,{gridColumn:'span '+span,minWidth:'0',minHeight:'40px',padding:'0',fontSize:'16px'});
    return b;
  }
  function draw(){
    pad.replaceChildren();
    Object.assign(pad.style,{gridTemplateColumns:'repeat(10,minmax(0,1fr))',gap:'2px',marginTop:'6px'});
    const letters=symbols?'!@#$%^&*()-_=+[]{};:\'"\\|<>?/~`,.':
      arabic?'ضصثقفغعهخحشسيبلاتنمكظطئءؤرىةوزأإآجدذ؟./@':
      'qwertyuiopasdfghjkl@zxcvbnm./';
    for(const ch of '1234567890'+(shift?letters.toUpperCase():letters)){
      key(ch,()=>{
        const point=ch.codePointAt(0);
        client.sendKey(point<=255?point:0x01000000+point,null);
        if(shift){shift=false;draw()}
      });
    }
    if(!symbols&&!arabic){
      const upper=key('⇧',()=>{shift=!shift;draw()});
      upper.setAttribute('aria-pressed',String(shift));
      upper.setAttribute('aria-label',copy('حروف كبيرة','Shift'));
    }
    key(symbols?'ABC':'#+=',()=>{symbols=!symbols;shift=false;arabic=false;draw()},2);
    key(arabic?'ABC':'عربي',()=>{arabic=!arabic;symbols=false;shift=false;draw()},2);
    key(copy('مسافة','Space'),()=>client.sendKey(32,'Space'),3);
    key('⌫',()=>client.sendKey(0xff08,'Backspace')).setAttribute('aria-label',copy('مسح حرف','Backspace'));
    key('↵',()=>client.sendKey(0xff0d,'Enter'),2).setAttribute('aria-label',copy('إدخال','Enter'));
  }
  return {
    cover(hidden){root.hidden=hidden;root.inert=hidden},
    remove(){root.remove();screen.style.maxHeight=maxHeight}
  };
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
  const line=document.createElement('div'),position=document.createElement('p'),cancel=document.createElement('button');
  position.setAttribute('role','status');
  line.hidden=true;
  cancel.type='button';
  line.append(position,cancel);
  clock.after(line);
  let view=null,channel=null,connected=false,generation=0,busy=false,currentOwner,binding,timer,opening;
  const watch=document.createElement('button'),handoff=document.createElement('button');
  watch.type=handoff.type='button';
  const observation=document.createElement('div');observation.className='browser-controls';observation.append(watch,handoff);line.after(observation);
  const step=document.createElement('section');step.hidden=true;step.className='watch-review';
  step.setAttribute('aria-live','polite');observation.after(step);
  let takeover=null,watching=false,watchTimer,taking=false,deciding=false,observedTurn,frameExpiry;
  const uncover=document.createElement('button');
  uncover.hidden=true;uncover.type='button';observation.append(uncover);
  function cover(hidden){
    view.viewOnly=hidden;
    screen.hidden=screen.inert=hidden;
    keys?.cover(hidden);
    uncover.textContent=hidden?copy('عرض شاشتي الخاصة','Show private screen'):copy('إخفاء شاشتي الخاصة','Hide private screen');
    uncover.hidden=false;
  }
  uncover.onclick=()=>{
    if(!connected||!dialog.open||document.hidden||Date.now()>=leaseEnd||currentOwner!==owner())return;
    if(!screen.hidden)return conceal();
    cover(false);
    message('الإيجنت موقوف. راجع عنوان الصفحة.','Agent stopped. Check the page address.');
  };
  let reopen; // Per-tab only. Never store in a URL, disk, logs or another session.
  let live=false,keys,leaseEnd=0,waiting,retryTimer,startingPrivate=false;
  const validWait=id=>typeof id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
  function withdraw(entry){
    if(validWait(entry.waitId))request('/api/browser',{action:'cancel-wait',binding:entry.binding,waitId:entry.waitId}).catch(()=>{});
  }
  function clearWait(cancelPending){
    clearTimeout(retryTimer);
    const entry=waiting;
    waiting=null;
    line.hidden=true;
    if(cancelPending&&entry){
      // Losing the network is safe. Without a live tab polling, the server
      // forgets this place in line and never starts a viewer by itself.
      withdraw(entry);
    }
  }
  cancel.onclick=()=>{
    if(!waiting)return;
    disconnect();
    message('اتلغى الانتظار. راجع حالة الإيجنت قبل المتابعة.','Wait cancelled. Check agent status before continuing.');
  };
  function waitForSpace(result,active){
    if(!live||!Number.isSafeInteger(result.position)||result.position<1||
       !validWait(result.waitId)||
       (waiting&&waiting.waitId!==result.waitId))throw Error('wait_expired');
    clearTimeout(retryTimer);
    const entry=waiting={waitId:result.waitId,binding};
    const poll=()=>{
      if(waiting!==entry||!active())return;
      if(document.hidden)return conceal();
      if(busy){retryTimer=setTimeout(poll,1000);return}
      change('private',entry);
    };
    retryTimer=setTimeout(poll,5000);
    cancel.textContent=copy('إلغاء الانتظار','Cancel wait');
    position.textContent=copy('ترتيبك في انتظار المتصفح '+result.position+' · هنحاول تلقائيًا.',
      'Browser queue position '+result.position+' · Retrying automatically.');
    line.hidden=false;
    message('سيب النافذة مفتوحة. ما تدخلش بيانات لحد ما تظهر الشاشة ويتأكد إيقاف الإيجنت.',
      'Keep this window open. Wait for the screen and confirmation that the agent has stopped before signing in.');
  }
  let lastStatus;
  function buttons(){
    button.disabled=busy;
    watch.hidden=handoff.hidden=!live||Boolean(view||waiting);
    watch.disabled=busy||taking||!binding;
    handoff.disabled=watch.disabled||!step.hidden||deciding||(watching&&!observedTurn);
    watch.textContent=watching?copy('إغلاق المشاهدة','Close preview'):copy('شاهد الإيجنت','Watch agent');
    handoff.textContent=copy('استلم بعد المهمة','Take over after task');
    for(const b of controls){
      b.disabled=busy||!binding||(taking&&!['stop','status'].includes(b.dataset.action))||(b.dataset.action==='private'&&Boolean(view||waiting));
      if(b.dataset.action==='extend')b.hidden=!connected;
      // Resume tears down the current desktop on the server. Do not
      // offer it on an already active account or an unverified session.
      if(b.dataset.action==='resume'&&!view&&lastStatus?.paused!==true)b.disabled=true;
      if(b.dataset.action==='stop'&&!view&&lastStatus?.mode==='off')b.disabled=true;
      if(b.dataset.action==='resume'&&takeover){
        b.textContent=copy('رجّع التحكم وارجع للمهمة','Return control and view task');
        b.title=copy('تقدر تستأنف المهمة من تفاصيلها بعد مراجعة الخطوات الخارجية.','Resume the task separately after checking external actions.');
      }else if(b.dataset.action==='resume'){
        b.title='';
        b.textContent=copy(b.dataset.ar,b.dataset.en);
      }
    }
  }
  function disconnect(){
    generation++;
    clearTimeout(frameExpiry);observedTurn=null;
    clearTimeout(watchTimer);watching=false;taking=false;deciding=false;step.hidden=true;step.replaceChildren();
    clearWait(true);
    leaseEnd=0;
    screen.inert=true;screen.hidden=false;uncover.hidden=true;
    keys?.remove();
    keys=null;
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
    const expires=leaseEnd=Date.now()+Math.min(300000,remainingMs);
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
    if(action==='resume'&&takeover)return confirm(copy(
      'قفلت التبويبات الحساسة؟ هترجّع للإيجنت إمكانية الوصول للحسابات المفتوحة. لو المهمة متوقفة، استأنفها بنفسك من تفاصيلها بعد مراجعة العمليات الخارجية.',
      'Have you closed sensitive tabs? The agent will regain access to signed-in accounts. If the task is paused, check external actions and resume it from task details.'));
    if(action==='resume')return confirm(copy(
      'قفلت صفحات كلمات المرور والبيانات الحساسة؟ بعد استئناف الإيجنت هيقدر يستخدم الحسابات المفتوحة.',
      'Have you closed sensitive tabs and password forms? Resuming gives the agent access to signed-in accounts.'));
    return true;
  }
  async function change(action,retry){
    if(busy||!dialog.open||!binding||!owner()||owner()!==currentOwner||!approve(action))return;
    if(action==='extend'&&!connected)return;
    if(action==='private'&&(document.hidden||view||(waiting||retry)&&waiting!==retry))return;
    if(!['private','status','extend'].includes(action))reopen=undefined;
    startingPrivate=action==='private';
    busy=true;
    lastStatus=null;
    if(!retry&&action!=='status'&&action!=='extend')disconnect();
    const id=generation,sessionBinding=binding,sessionOwner=currentOwner;
    const active=()=>id===generation&&sessionOwner===owner()&&binding===sessionBinding&&dialog.open;
    buttons();
    if(!retry)message('لحظة…','Please wait…');
    try{
      // Load the authenticated viewer before starting the short, single-use
      // ticket. A slow first module download must not consume its lifetime.
      const RFB=action==='private'?(await import('/viewer/core/rfb.js')).default:null;
      if(!active())return;
      if(action==='private'&&document.hidden)return conceal();
      const result=await request('/api/browser',{action,binding,...(retry?{waitId:retry.waitId}:action==='private'&&reopen?{reopen}:{})});
      if(!active()||action==='private'&&document.hidden){
        // There may have been no queue ID to withdraw at the instant of hiding.
        // Never attach a late viewer or resume a possibly paused agent here.
        if(action==='private'&&!retry&&result.mode==='waiting'&&sessionOwner===owner()&&binding===sessionBinding)
          withdraw({binding:sessionBinding,waitId:result.waitId});
        if(active())conceal();
        return;
      }
      if(action==='private'){
        if(result.mode==='waiting')return waitForSpace(result,active);
        clearWait(false);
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
            if(Date.now()>=leaseEnd)return closed();
            reopen=result.proof;
            connected=true;buttons();
            if(live)keys=touchControls(screen,client,copy,
              ()=>connected&&view===client&&active()&&!document.hidden&&!screen.hidden&&Date.now()<leaseEnd,closed);
            if(document.hidden)return conceal();
            cover(false);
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
        lastStatus={mode:result.mode,paused:result.paused};
        if(result.mode==='busy')message('البيئة مشغولة. راجع الحالة بعد لحظات.','Environment busy. Check again shortly.');
        else if(result.paused&&result.mode==='off'&&action!=='erase')message(
          'سطح المكتب مغلق. الإيجنت موقوف. جلسات المواقع المحفوظة ممكن تفضل مسجلة بعد الاستئناف.',
          'Desktop off. Agent paused. Saved website sessions may still be signed in when you resume.');
        else if(result.paused&&result.mode==='private')message(
          'الشاشة الخاصة نشطة والإيجنت موقوف. تأكد من إغلاق الصفحات الحساسة قبل الاستئناف.',
          'Private desktop active. Agent paused. Close sensitive pages before resuming.');
        else if(result.paused)message(action==='erase'?'اتمسح ملف المتصفح. الإيجنت موقوف.':'الإيجنت موقوف لحد ما تستأنفه.',
          action==='erase'?'Browser profile deleted. Agent paused.':'Agent paused until you resume it.');
        else if(action==='resume'&&takeover&&result.mode==='off'&&result.paused===false){
          const id=takeover.id;
          close();button.dispatchEvent(new CustomEvent('return-task',{detail:id}));
        }
        else if(result.mode==='agent')message('الإيجنت متاح وبيئة التشغيل شغالة.','Agent available. Desktop running.');
        else message('الإيجنت متاح. هيفتح بيئتك عند تشغيل مهمة.','Agent available. Your environment starts on demand.');
      }
    }catch(error){
      if(active()){
        disconnect();
        if(error.message==='login'){
          binding=null;
          button.hidden=true;
          message('الجلسة اتغيّرت. حدّث الصفحة وراجع الحساب المفتوح.','Session changed. Refresh the page and check the current account.');
        }else if(error.message==='wait_expired'){
          message('انتهى الانتظار. راجع الحالة واضغط «دخول خاص» من جديد.',
            'Your wait expired. Check the status and select Private sign-in again.');
        }else if(live&&error.message==='runtime_unavailable'){
          message('المتصفح غير متاح حاليًا. لو في مهمة شغالة استنى لحد ما تخلص، وبعدها اضغط «تحديث الحالة». ما تكتبش كلمة المرور في الشات.',
            'Browser unavailable. Let any running task finish, then select Check status. Keep passwords out of chat.');
        }else message('تعذّر تأكيد الحالة. ما تكتبش بيانات دخول. راجع الحالة بعد انتهاء المهمة.',
          'Status unavailable. Do not enter credentials. Check again after the running task finishes.');
      }
    }finally{
      startingPrivate=false;busy=false;
      buttons();
    }
  }
  watch.onclick=()=>observe(null);
  async function observe(initialTask){
    if(watching){disconnect();message('اتقفلت المشاهدة.','Preview closed.');return}
    if(document.hidden||view||waiting||busy||taking||!dialog.open||currentOwner!==owner())return;
    disconnect();watching=true;buttons();
    const current=generation,still=()=>watching&&current===generation&&dialog.open&&!document.hidden&&owner()===currentOwner;
    const image=document.createElement('img');
    image.alt=copy('معاينة للقراءة فقط','Read-only desktop');
    image.className='watch-frame';
    message('معاينة فقط. استخدم الاستلام للدخول الخاص.','Read only. Use Take over to sign in privately.');
    let shown=null,decided=null,job=initialTask,attempt,waitingSince=0,hadFrame=false;
    function showReview(review){
      if(!review||review.expires<=Date.now()||review.id===decided){
        shown=null;step.hidden=true;step.replaceChildren();buttons();return;
      }
      if(shown===review.id)return;
      shown=review.id;
      const title=document.createElement('strong'),detail=document.createElement('pre'),row=document.createElement('div');
      row.className='browser-controls';
      title.textContent=copy('راجع خطوة المتصفح قبل ','Review this browser action by ')+new Date(review.expires).toLocaleTimeString();
      detail.textContent=review.detail;detail.dir='auto';
      for(const [action,caption] of [['decline',copy('رفض','Decline')],['approve',copy('موافقة مرة واحدة','Approve once')]]){
        const b=document.createElement('button');b.type='button';b.textContent=caption;row.append(b);
        b.onclick=async()=>{
          if(!still()||shown!==review.id||decided===review.id||review.expires<=Date.now())return;
          decided=review.id;deciding=true;showReview(null);
          try{
            await request('/api/studio',{action,id:review.id});
            if(still())message('تم تسجيل قرارك.','Decision saved.');
          }catch{
            if(still()){decided=null;message('تعذر تأكيد القرار. راجع حالة المهمة.','Decision unconfirmed. Check the task status.')}
          }finally{if(still()){deciding=false;buttons()}}
        };
      }
      step.replaceChildren(title,detail,row);step.hidden=false;buttons();
    }
    const next=async()=>{
      if(!still())return;
      try{
        const {frame,review,task,preparing,withheld,attempt:turn}=await request('/api/browser',{action:'watch',binding,
          ...(job?{task:job}:{}),...(attempt!=null?{attempt}:{})});
        if(!still())return;
        if(typeof task!=='string'||!task||!Number.isSafeInteger(turn)||job&&task!==job||
           attempt!=null&&turn!==attempt)throw Error('no_active_task');
        attempt=turn;job=task;
        observedTurn={task,attempt};
        clearTimeout(frameExpiry);
        frameExpiry=setTimeout(()=>{
          if(!still())return;
          observedTurn=null;showReview(null);
          image.removeAttribute('src');screen.replaceChildren();
          if(!waitingSince)waitingSince=Date.now();
          message('بانتظار تحديث من المتصفح…','Waiting for a fresh browser update…');
        },4200);
        showReview(review);
        if(preparing||review||withheld){
          if(!waitingSince)waitingSince=Date.now();
          if(Date.now()-waitingSince>90000)throw Error('preview_timeout');
          screen.replaceChildren();image.removeAttribute('src');
          if(review)message('المعاينة متوقفة أثناء المراجعة.','Preview paused during review.');
          else if(withheld)message('المعاينة متاحة أثناء قراءة صفحة عامة فقط.','Preview is available during public reads only.');
          else message('المتصفح بيتجهّز. المشاهدة هتبدأ تلقائيًا.','Preparing your browser. Preview will start automatically.');
          watchTimer=setTimeout(next,2000);
          return;
        }
        if(!frame)throw Error('runtime_unavailable');
        if(waitingSince)message('معاينة فقط. استخدم الاستلام للدخول الخاص.','Read only. Use Take over to sign in privately.');
        waitingSince=0;hadFrame=true;
        image.src='data:image/png;base64,'+frame;screen.replaceChildren(image);
        watchTimer=setTimeout(next,1800);
      }catch(error){
        if(!still())return;
        disconnect();
        if(error.message==='no_active_task'){
          if(hadFrame||job)message('انتهت المشاهدة. راجع النتيجة في تفاصيل المهمة.','Preview ended. Check the result in Task details.');
          else message('شغّل مهمة الأول، وبعدها اختار المشاهدة.','Start a task before opening the preview.');
        }else if(error.message==='preview_paused')message('المشاهدة مقفولة أثناء التحكم الخاص.','Preview is off during private control.');
        else message('المشاهدة اتقطعت. راجع حالة المهمة قبل المحاولة تاني.','Preview interrupted. Check task status before opening it again.');
      }
    };
    await next();
  };
  handoff.onclick=async()=>{
    if(document.hidden||view||waiting||busy||taking||!step.hidden||deciding||!dialog.open||currentOwner!==owner()||!binding)return;
    const watched=observedTurn;
    if(watching&&!watched)return;
    disconnect();taking=true;buttons();const current=generation,requestedBinding=binding;
    const active=()=>!document.hidden&&generation===current&&dialog.open&&owner()===currentOwner&&binding===requestedBinding;
    let action='handoff';
    const end=()=>{taking=false;buttons()};
    const started=Date.now();
    const next=async()=>{
      if(!active())return;
      if(busy){watchTimer=setTimeout(next,900);return}
      try{
        const turn=action!=='handoff'?{}:takeover?{task:takeover.id,...(takeover.turn!=null?{attempt:takeover.turn}:{})}:watched||{};
        const result=await request('/api/browser',{action,binding,...turn});
        if(!active())return;
        if(!result.paused||result.mode==='private')throw Error();
        if(result.mode!=='busy'){end();return change('private')}
        if(action==='handoff'&&takeover?.attempt){
          // Pause the exact attempt only after the broker has closed new
          // admissions. Never replay if the abort request is inconclusive.
          const {id,attempt}=takeover;
          message('طلبنا إيقاف الدور. استنى تأكيد العزل.','Stopping the turn. Wait for private isolation.');
          const stopped=await request('/api/agent/control',{action:'stop',id,attempt}).catch(()=>null);
          if(!active())return;
          message(stopped?.requested?'في انتظار إيقاف الدور بأمان.':'لم يتأكد الإيقاف. هنستنى انتهاء الدور بأمان.',
            stopped?.requested?'Waiting for the turn to stop safely.':'Stop unconfirmed. Waiting for the turn to finish safely.');
          action='status';watchTimer=setTimeout(next,1800);return;
        }
        message('استنى المهمة الحالية تخلص. المهام التالية موقوفة لحد الاستئناف.','Finishing this task. Further tasks stay paused until you resume.');
        action='status';watchTimer=setTimeout(next,3000);
      }catch(error){
        if(!active())return;
        // Only the specific pre-admission conflict is safe to retry.
        if(action==='handoff'&&error.message==='handoff_starting'&&Date.now()-started<90000){
          message('جاري تجهيز الاستلام، سيب النافذة مفتوحة.','Preparing the handoff. Keep this window open.');
          watchTimer=setTimeout(next,3000);return;
        }
        end();
        if(error.message==='no_active_task'){
          message('محاولة التنفيذ اتغيّرت. ارجع للمهمة وراجع حالتها.','This turn ended or changed. Reopen task details.');return;
        }
        if(error.message==='decision_required'){
          message('راجع الخطوة المعلّقة في المشاهدة أو تفاصيل المهمة الأول.','Review the pending action in the preview or Task details first.');return;
        }
        message('راجع الحالة قبل الدخول الخاص.','Check status before private sign-in.');
      }
    };
    await next();
  };
  function conceal(){
    if(!dialog.open)return;
    if(taking){
      // The server may already have paused the agent. Invalidate any late
      // reply without issuing a stop, opening a screen or resuming work.
      disconnect();
      message('وقفنا طلب الاستلام على الجهاز ده. اتأكد من حالة الإيجنت قبل ما تكمل.',
        'Handoff interrupted on this device. Check whether the agent is paused before continuing.');
      return;
    }
    if(watching){
      disconnect();message('اتقفلت المشاهدة.','Preview closed.');return;
    }
    if(!connected){
      if(waiting||startingPrivate||view){
        disconnect();
        message('وقفنا فتح الشاشة على الجهاز ده. راجع حالة الإيجنت قبل الدخول الخاص من جديد.',
          'Opening interrupted on this device. Check agent status before starting private sign-in again.');
      }
      return;
    }
    cover(true);
    message('الشاشة مخفية. الإيجنت موقوف.','Screen hidden. Agent paused.');
  }
  document.addEventListener?.('visibilitychange',()=>{if(document.hidden)conceal()});
  window.addEventListener('offline',()=>{
    if(!dialog.open)return;
    // A lost viewer must never reconnect or replay keyboard input by itself.
    disconnect();
    message('الاتصال اتقطع. راجع حالة الإيجنت بعد رجوعه قبل إعادة فتح الشاشة.',
      'Connection lost. Check agent status after reconnecting before opening the viewer again.');
  });
  function close(){
    disconnect();
    dialog.close();
  }
  dialog.addEventListener('close',()=>{if(!dialog.open){takeover=null;disconnect()}});
  window.addEventListener('pagehide',()=>{if(dialog.open)close()});
  el('closeBrowser').onclick=close;
  button.onclick=()=>{lastStatus=null;currentOwner=owner();dialog.showModal();change('status')};
  button.addEventListener('take-task',event=>{
    const {id,attempt,turn=attempt}=event.detail||{};
    if(button.hidden||busy||dialog.open||!binding||!owner()||!live||
       typeof id!=='string'||!/^[-a-z0-9_]{1,64}$/i.test(id))return;
    takeover={id,attempt:Number.isSafeInteger(attempt)?attempt:null,turn:Number.isSafeInteger(turn)?turn:null};
    currentOwner=owner();dialog.showModal();
    message('بنوقف المشاهدة ونعزل المتصفح. لا تدخل بيانات دلوقتي.','Isolating your browser. Do not enter credentials yet.');
    void handoff.onclick();
  });
  button.addEventListener('preview-task',event=>{
    if(button.hidden||busy||dialog.open||!binding||!owner()||typeof event.detail!=='string'||!/^[\w-]{1,64}$/.test(event.detail))return;
    if(!live)return button.click();
    currentOwner=owner();dialog.showModal();observe(event.detail);
  });
  for(const b of controls)b.onclick=()=>change(b.dataset.action);
  return state=>{
    const next=state.privateBrowser&&state.user&&state.browserBinding;
    const nextLive=state.privateBrowserLive===true;
    if(dialog.open&&(!next||owner()!==currentOwner||binding!==next||live!==nextLive))close();
    if(binding!==next||live!==nextLive||owner()!==currentOwner)reopen=undefined;
    live=nextLive;
    binding=next;
    button.hidden=!binding;
    el('browserToolLabel').textContent=copy('المتصفح','Browser');
    el('privateTitle').textContent=copy('متصفحك الخاص','Your browser');
    el('closeBrowser').textContent=copy('إغلاق','Close');
    el('privateInfo').textContent=live?copy(
      'اضغط «دخول خاص» واستنى ظهور «الإيجنت موقوف». افتح موقع HTTPS عام وتأكد من عنوانه قبل كتابة كلمة المرور. على الموبايل اختار الخانة ثم «لوحة المفاتيح». الشاشة والكتابة بتمر عبر خادم لورد. جدّد قبل ٥ دقائق، بحد أقصى ١٥ دقيقة. إغلاق الشاشة يسيب الإيجنت موقوف.',
      'Select Private sign-in and wait for “Agent stopped”. Check the public HTTPS address before entering a password. On mobile, tap the field, then Keyboard. Screen and keystrokes pass through the Lord server. Renew within 5 minutes, up to 15 minutes total. Closing keeps the agent paused.'):copy(
      'الدخول الخاص بيوقف الإيجنت. الشاشة والكتابة بتمر عبر خادم لورد. جدّد الجلسة قبل نهاية ٥ دقائق، بحد أقصى ١٥ دقيقة. إغلاق الشاشة ما بيستأنفش الإيجنت.',
      'Private sign-in stops the agent. Screen and keyboard data pass through the Lord server. Renew within 5 minutes, up to 15 minutes total. Closing the viewer keeps the agent paused.');
    for(const b of controls)b.textContent=copy(b.dataset.ar,b.dataset.en);
    buttons();
  };
}
