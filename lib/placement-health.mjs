// A short-lived receipt distinguishes requests that reach the application
// from frames that never reach it. No cookies, accounts or network identifiers
// are recorded. The test never loads Google scripts or requests impressions.
import {randomBytes} from 'node:crypto';
const pending=new Map();
function entry(id){
  const item=pending.get(id);
  if(item&&item.until>Date.now())return item;
  pending.delete(id);
}
export function recordProbe(id,stage){
  const item=entry(id);
  if(item&&item.stage==='waiting')item.stage=stage;
}
export function probeStatus(id){return entry(id)?.stage||'expired'}

export function checkPage(res,req,origin,publisher){
  if(req.method!=='GET'||!publisher||new URL(origin).host!==req.headers.host){
    res.writeHead(404,{'Cache-Control':'no-store'});return res.end();
  }
  while(pending.size>=256)pending.delete(pending.keys().next().value);
  const id=randomBytes(16).toString('hex'),nonce=randomBytes(18).toString('base64');
  pending.set(id,{until:Date.now()+60000,stage:'waiting'});
  setTimeout(()=>pending.delete(id),60000).unref();
  const url=publisher+'/publisher-slot.html';
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
    'X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; "+
      "style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; connect-src 'self'; frame-src "+url});
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Lord AI · Ad frame check</title>
  <style nonce="${nonce}">
    body{margin:0;padding:8vh 16px;background:#f5f7fa;color:#192236;font:16px/1.6 system-ui}
    main{max-width:550px;margin:auto;padding:clamp(18px,5vw,36px);background:white;border-radius:18px;border:1px solid #dbe1ed}
    h1{font-size:1.4rem;margin:.7em 0}small{font-weight:700;color:#4f46bd}p{color:#47566d}
    output{display:block;padding:16px;border-radius:12px;background:#eff3fc}output[data-ok=true]{background:#dff8ea;color:#115631}
    output[data-ok=false]{background:#fff1dd;color:#783906}iframe{width:100%;height:95px;border:0}
  </style>
  <main><small>Lord AI · Web / PWA</small>
  <h1>Ad frame check</h1><p>No Google requests or impressions. This test checks the connection and page isolation only.</p>
  <output role="status">Checking the publisher frame…</output>
  <iframe title="Publisher check" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>
  </main>
  <script nonce="${nonce}">
  (()=>{
    const frame=document.querySelector('iframe'),status=document.querySelector('output');
    const ar=navigator.language.startsWith('ar'),tr=(en,arabic)=>ar?arabic:en;
    if(ar){
      document.documentElement.lang='ar';document.documentElement.dir='rtl';
      document.querySelector('h1').textContent='فحص إطار الإعلانات';
      document.querySelector('p').textContent='يفحص الاتصال وعزل الصفحة فقط. لا يطلب إعلانات من جوجل ولا يسجل مرات ظهور.';
      status.textContent='جارٍ فحص الإطار…';
    }
    const errors={
      waiting:tr('The frame request did not reach the application. Check domain routing, edge protection and browser restrictions.','طلب الإطار لم يصل للتطبيق. راجع توجيه النطاق وحماية الموقع وقيود المتصفح.'),
      host:tr('The proxy did not preserve the publisher hostname.','لم يصل اسم نطاق الإعلان الصحيح من الخادم الوسيط.'),
      metadata:tr('The browser or proxy did not send the expected frame headers.','ترويسات الإطار من المتصفح أو الخادم الوسيط غير مطابقة.'),
      served:tr('The server returned the frame but the browser did not confirm execution. Check framing and script policies.','أرسل الخادم الإطار ولم يؤكد المتصفح تشغيله. راجع سياسات الإطارات والبرامج النصية.'),
      isolation:tr('The frame could read its parent or storage access failed.','فشل عزل الصفحة أو تعذّر الوصول لتخزين الإطار.'),
      expired:tr('Test expired or unavailable. Open a fresh check.','انتهت صلاحية الفحص أو تعذّر التحقق. افتح فحصًا جديدًا.')
    };
    const done=(message,ok)=>{
      if(!frame.isConnected)return;
      status.textContent=message;status.dataset.ok=String(ok);frame.remove();clearTimeout(timer);
    };
    const timer=setTimeout(async()=>{
      let stage;
      try{
        const r=await fetch('/api/ads/placement-check?id=${id}',{
          mode:'same-origin',redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(4000)});
        if(r.ok)stage=(await r.json()).stage;
      }catch{}
      done(errors[stage]||errors.expired,false);
    },12000);
    addEventListener('message',event=>{
      if(event.origin!==${JSON.stringify(publisher)}||event.source!==frame.contentWindow||
         event.data?.type!=='lord-probe'||event.data.id!=='${id}')return;
      if(event.data.ok!==true)return done(errors.isolation,false);
      done(tr('Connected. The frame can use its own storage and cannot read this page.','تم الاتصال. تخزين الإطار متاح ولا يمكنه قراءة الصفحة الأصلية.'),true);
    });
    frame.src=${JSON.stringify(url)}+'?surface=web&slot=rail&probe=${id}';
  })();
  </script></html>`);
}
