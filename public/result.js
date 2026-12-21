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
// Render simple full-result tables as inert DOM. Treat every other reply,
// including Markdown with embedded HTML or links, as literal text.
function render(value){
  const lines=value.trim().split(/\r?\n/);
  if(lines.length<3||lines.length>101||!lines.every(s=>/^\|.+\|$/.test(s.trim())))return;
  const rows=lines.map(s=>s.trim().slice(1,-1).split('|').map(x=>x.trim()));
  const width=rows[0].length;
  if(width<2||width>12||rows.some(row=>row.length!==width)||
     !rows[1].every(x=>/^:?-{3,}:?$/.test(x)))return;
  const table=document.createElement('table');
  const head=table.createTHead(),data=table.createTBody();
  for(const [i,row] of rows.entries()){
    if(i===1)continue;
    const tr=(i?data:head).insertRow();
    for(const v of row){
      const cell=document.createElement(i?'td':'th');
      if(!i)cell.scope='col';
      cell.dir='auto';cell.textContent=v;tr.append(cell);
    }
  }
  table.dir=/\p{Script=Arabic}/u.test(rows[0].join(' '))?'rtl':'ltr';
  return table;
}
let timer,sequence=0;
function clear(){
  sequence++;
  clearTimeout(timer);
  body.textContent=ar?'الرابط غير متاح أو انتهت صلاحيته.':'This link is unavailable or has expired.';
  foot.textContent='';
}
async function load(){
  clearTimeout(timer);
  if(!/^[\w-]{43}$/.test(key))return clear();
  const current=++sequence;
  try{
    const r=await fetch('/api/public-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key}),credentials:'same-origin',referrerPolicy:'same-origin',cache:'no-store',redirect:'error'});
    if(current!==sequence)return;
    if(r.status===404||r.status===410)return clear();
    if(!r.ok)throw Error();
    const {result,expires}=await r.json();
    if(current!==sequence)return;
    if(!Number.isSafeInteger(expires)||expires<=Date.now()||typeof result!=='string')return clear();
    body.replaceChildren(render(result)??document.createTextNode(result));
    foot.textContent=(ar?'متاح حتى ':'Available until ')+new Date(expires).toLocaleString();
    timer=setTimeout(()=>document.hidden||Date.now()>=expires?clear():load(),Math.min(60000,expires-Date.now()));
  }catch{
    if(sequence!==current)return;
    clear();
    body.textContent=ar?'تعذر تحميل النتيجة الآن. ':'The result could not be loaded. ';
    const retry=document.createElement('button');
    retry.type='button';retry.textContent=ar?'إعادة المحاولة':'Try again';
    retry.addEventListener('click',()=>{retry.disabled=true;load()},{once:true});
    body.append(retry);
  }
}
addEventListener('pagehide',()=>{clearTimeout(timer);clear()});
addEventListener('pageshow',e=>{if(e.persisted)load()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()});
load();
