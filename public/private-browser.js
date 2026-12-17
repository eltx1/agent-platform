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
  let view=null,connected=false,generation=0,busy=false,currentOwner,binding,timer;
  function buttons(){
    button.disabled=busy;
    for(const b of controls){
      b.disabled=busy||!binding||(b.dataset.action==='private'&&Boolean(view));
      if(b.dataset.action==='extend')b.hidden=!connected;
    }
  }
  function disconnect(){
    generation++;
    clearInterval(timer);
    clock.hidden=true;
    clock.textContent='';
    const active=view;
    view=null;connected=false;
    try{active?.disconnect()}finally{screen.replaceChildren();buttons()}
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
    const id=generation;
    const active=()=>id===generation&&currentOwner===owner()&&dialog.open;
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
        view=new RFB(screen,'wss://'+location.host+'/api/browser/view',{
          wsProtocols:['binary','lord-view-'+result.proof],shared:false
        });
        view.scaleViewport=true;
        view.addEventListener('connect',()=>{
          if(!active())return;
          connected=true;buttons();
          message('الإيجنت موقوف. سجّل الدخول هنا واقفل صفحات البيانات الحساسة قبل الاستئناف.',
            'Agent stopped. Sign in here and close sensitive tabs before resuming.');
        });
        view.addEventListener('disconnect',()=>{if(active()){view=null;closed()}});
        showLease(result.remainingMs);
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
