import {previewApp} from './interactive-app.js';

// The owner opens the current draft, not a public snapshot or executable HTML.
// All row edits still pass the opaque frame validator and revision checks.
const status=document.getElementById('message'),save=document.querySelector('button');
const id=location.pathname.split('/').at(-2);
const t=(ar,en)=>document.documentElement.lang==='ar'?ar:en;
let dirty=false;
async function request(action,data={}){
  const response=await fetch('/api/lord',{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({action,id,kind:'draft',...data})});
  if(!response.ok)throw Error(String(response.status));
  return response.json();
}
async function launch(){
  const item=await request('read');
  if(item.category!=='app')throw Error('app');
  let body=item.body,revision=item.revision,busy=false;
  const frame=previewApp(body,next=>{
    body=next;dirty=true;save.disabled=busy;
    status.textContent=t('تعديلات غير محفوظة','Unsaved changes');
  });
  document.title=frame.title;
  document.querySelector('main').append(frame);
  status.textContent=t('تطبيق خاص · لإضافته للشاشة الرئيسية استخدم قائمة المتصفح','Private app · Add to Home Screen from your browser menu');
  save.onclick=async()=>{
    if(busy||!dirty)return;
    const snapshot=body;
    busy=save.disabled=true;
    try{
      const result=await request('save',{category:'app',name:item.name,body:snapshot,revision});
      revision=result.revision;dirty=body!==snapshot;
      status.textContent=dirty?t('تعديلات غير محفوظة','Unsaved changes'):t('تم الحفظ في لورد','Saved in Lord');
    }catch(error){
      status.textContent=error.message==='409'?t('هناك نسخة أحدث. راجع تعديلاتك قبل إعادة التحميل.','A newer version exists. Review your edits before reloading.'):
        t('تعذر الحفظ. تحقق من الاتصال وتسجيل الدخول.','Could not save. Check your connection and sign-in.');
    }finally{busy=false;save.disabled=!dirty}
  };
}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true}});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
launch().catch(()=>status.textContent=t('تعذر فتح التطبيق. سجّل الدخول بحساب المالك ثم أعد فتحه.','Cannot open this app. Sign in with the owner account and reopen it.'));
