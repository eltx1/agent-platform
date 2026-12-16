export function privateBrowser({request,language,owner}){
  const el=id=>document.getElementById(id);
  const dialog=el('privateBrowser'),screen=el('privateScreen'),status=el('privateStatus');
  const button=el('openBrowser');
  const copy=(ar,en)=>language()==='ar'?ar:en;
  let view=null,generation=0,busy=false,currentOwner;
  function disconnect(){
    generation++;
    view?.disconnect();view=null;screen.replaceChildren();
  }
  const message=(ar,en)=>{status.textContent=copy(ar,en)};
  async function change(action){
    if(busy||!owner()||owner()!==currentOwner)return;
    if(action==='erase'&&!confirm(copy('تمسح ملف المتصفح وكل جلساته على لورد؟ التنزيلات والمهام هتفضل موجودة.','Delete the browser profile and all its local sessions? Downloads and tasks will be kept.')))return;
    busy=true;
    disconnect();
    const id=generation;
    for(const b of dialog.querySelectorAll('[data-action]'))b.disabled=true;
    message('لحظة…','Please wait…');
    try{
      const result=await request('/api/browser',{action});
      if(id!==generation||currentOwner!==owner()||!dialog.open)return;
      if(action==='private'){
        if(!result.paused||result.mode!=='private')throw Error();
        const {default:RFB}=await import('/viewer/core/rfb.js');
        if(id!==generation||currentOwner!==owner()||!dialog.open)return;
        view=new RFB(screen,'wss://'+location.host+'/api/browser/view',{wsProtocols:['binary']});
        view.scaleViewport=true;
        view.addEventListener('connect',()=>{
          if(generation===id)message('الإيجنت موقوف. سجّل الدخول هنا واقفل صفحات البيانات الحساسة قبل الاستئناف.','Agent stopped. Sign in here and close sensitive tabs before resuming.');
        });
        view.addEventListener('disconnect',()=>{
          if(generation===id)message('الشاشة اتقفلت. راجع الحالة قبل المتابعة.','Viewer closed. Check the current status before continuing.');
        });
      }else if(result.paused){
        message(action==='erase'?'اتمسح ملف المتصفح. الإيجنت موقوف.':'الإيجنت موقوف لحد ما تستأنفه.',
          action==='erase'?'Browser profile deleted. Agent paused.':'Agent paused until you resume it.');
      }else message('الإيجنت متاح. هيفتح بيئتك عند تشغيل مهمة.','Agent available. Your environment starts on demand.');
    }catch{
      if(generation===id)message('تعذّر تأكيد الحالة. ما تكتبش بيانات دخول. راجع الحالة بعد انتهاء المهمة.','Status unavailable. Do not enter credentials. Check again after the running task finishes.');
    }finally{
      busy=false;
      for(const b of dialog.querySelectorAll('[data-action]'))b.disabled=false;
    }
  }
  dialog.addEventListener('close',disconnect);
  el('closeBrowser').onclick=()=>dialog.close();
  button.onclick=()=>{currentOwner=owner();dialog.showModal();change('status')};
  for(const b of dialog.querySelectorAll('[data-action]'))b.onclick=()=>change(b.dataset.action);
  return state=>{
    button.hidden=!state.user||!state.privateBrowser;
    if(dialog.open&&(button.hidden||owner()!==currentOwner))dialog.close();
    button.textContent=copy('المتصفح','Browser');
    el('privateTitle').textContent=copy('متصفحك الخاص','Your browser');
    el('closeBrowser').textContent=copy('إغلاق','Close');
    el('privateInfo').textContent=copy('الإغلاق لا يستأنف الإيجنت. لما تستأنفه هيقدر يستخدم الحسابات المفتوحة.','Closing this window does not resume the agent. Resuming lets it use signed-in accounts.');
    for(const b of dialog.querySelectorAll('[data-action]'))b.textContent=copy(b.dataset.ar,b.dataset.en);
  };
}
