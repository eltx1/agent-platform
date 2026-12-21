const key=location.hash.slice(1);
history.replaceState(null,'','/result');
const body=document.getElementById('text'),foot=document.getElementById('end');
const ar=navigator.language.startsWith('ar');
let timer;
function clear(){
  body.textContent=ar?'الرابط غير متاح أو انتهت صلاحيته.':'This link is unavailable or has expired.';
  foot.textContent='';
}
async function load(){
  clearTimeout(timer);
  try{
    const r=await fetch('/api/public-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key}),credentials:'omit',cache:'no-store',redirect:'error'});
    if(!r.ok)throw Error();
    const {result,expires}=await r.json();
    if(expires<=Date.now())return clear();
    body.textContent=result;
    foot.textContent=(ar?'متاح حتى ':'Available until ')+new Date(expires).toLocaleString();
    timer=setTimeout(()=>document.hidden?clear():load(),Math.min(60000,expires-Date.now()));
  }catch{clear()}
}
addEventListener('pagehide',()=>{clearTimeout(timer);clear()});
addEventListener('pageshow',e=>{if(e.persisted)load()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()});
load();
