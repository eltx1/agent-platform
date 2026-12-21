import {previewNode,studioDraft} from './studio-preview.js';
const key=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
const body=document.getElementById('text'),foot=document.getElementById('end');
const ar=navigator.language.startsWith('ar');
if(ar){
  document.documentElement.lang='ar';
  document.documentElement.dir='rtl';
  document.getElementById('kind').textContent='نتيجة مشتركة';
  document.title='نتيجة مشتركة · Lord AI';
}
let timer,expiry,sequence=0;
function clear(){
  sequence++;
  clearTimeout(timer);clearTimeout(expiry);
  body.textContent=ar?'الرابط غير متاح أو انتهت صلاحيته.':'This link is unavailable or has expired.';
  foot.textContent='';
}
async function load(){
  clearTimeout(timer);
  if(!/^[\w-]{43}$/.test(key))return clear();
  const current=++sequence,abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),12000);
  try{
    const r=await fetch('/api/public-result',{method:'POST',signal:abort.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({key}),credentials:'same-origin',referrerPolicy:'same-origin',cache:'no-store',redirect:'error'});
    if(current!==sequence)return;
    if(r.status===404||r.status===410)return clear();
    if(!r.ok)throw Error();
    const {result,expires,category}=await r.json();
    if(current!==sequence)return;
    if(!Number.isSafeInteger(expires)||expires<=Date.now()||typeof result!=='string')return clear();
    const draft=category?{category,body:result}:studioDraft(result);
    try{body.replaceChildren(previewNode(draft.body,draft.category,(a,b)=>ar?a:b,true))}
    catch{body.textContent=result}
    clearTimeout(expiry);
    foot.textContent=(ar?'متاح حتى ':'Available until ')+new Date(expires).toLocaleString();
    timer=setTimeout(()=>{
      if(document.hidden||Date.now()>=expires)return clear();
      // An outstanding refresh must not keep expired content visible.
      expiry=setTimeout(clear,Math.min(60000,Math.max(0,expires-Date.now())));
      load();
    },Math.min(45000,expires-Date.now()));
  }catch{
    if(sequence!==current)return;
    clear();
    body.textContent=ar?'تعذر تحميل النتيجة الآن. ':'The result could not be loaded. ';
    const retry=document.createElement('button');
    retry.type='button';retry.textContent=ar?'إعادة المحاولة':'Try again';
    retry.addEventListener('click',()=>{retry.disabled=true;load()},{once:true});
    body.append(retry);
  }finally{clearTimeout(timeout)}
}
addEventListener('pagehide',()=>{clearTimeout(timer);clear()});
addEventListener('pageshow',e=>{if(e.persisted)load()});
document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();else load()});
load();
