// The web process has neither a router management credential nor a decryption
// key. A host operator must open a separate short-lived receiver for the
// exact signed-in browser. No pairing id supplied by a client is trusted.
import {createHash,generateKeyPairSync,privateDecrypt,randomBytes} from 'node:crypto';
import {createServer,request} from 'node:http';
import {fstatSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const valid=x=>typeof x==='string'&&/^[A-Za-z0-9+/]{512}$/.test(x);
const deny=()=>{throw Object.assign(Error('unavailable'),{status:403,code:'forbidden'})};
export function pairing(user,session){
  if(!user?.id||!session)deny();
  return createHash('sha256').update(JSON.stringify(['nim-pair-v1',user.id,session])).digest('hex').slice(0,24);
}
function address(dir,id){
  if(typeof id!=='string'||!/^[a-f0-9]{24}$/.test(id))deny();
  return join(dir,'nim-'+id+'.sock');
}
export async function exchange(dir,id,body){
  const socketPath=address(dir,id);
  if(body!==undefined&&(!body||Object.keys(body).length!==1||!valid(body.box)))deny();
  return new Promise(resolve=>{
    const req=request({socketPath,method:body?'POST':'GET',path:'/',agent:false,signal:AbortSignal.timeout(3500)},res=>{
      let text='';
      res.on('error',()=>resolve(null));
      res.on('data',b=>{text+=b;if(text.length>1024)res.destroy()});
      res.on('end',()=>resolve(res.statusCode===200?text:null));
    });
    req.on('error',()=>resolve(null));
    req.end(body?.box);
  });
}

export function receiver(accept,ttl=1200000){
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072});
  const spki=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const expires=Date.now()+ttl;
  let used=false;
  const server=createServer({requestTimeout:5000,headersTimeout:5000},async(req,res)=>{
    res.setHeader('Connection','close');
    const reject=()=>{res.writeHead(403);res.end()};
    if(used||Date.now()>=expires||req.url!=='/')return reject();
    if(req.method==='GET')return res.end(spki);
    if(req.method!=='POST')return reject();
    let plain;
    try{
      let box='';
      for await(const b of req){box+=b;if(box.length>512)deny()}
      if(!valid(box)||used||Date.now()>=expires)deny();
      plain=privateDecrypt({key:privateKey,oaepHash:'sha256'},Buffer.from(box,'base64'));
      if(!/^nvapi-[a-zA-Z0-9_-]{24,248}$/.test(plain.toString('latin1')))deny();
      used=true;
      await accept(plain);
      res.end('accepted');
    }catch{reject()}
    finally{plain?.fill(0);if(used)server.close()}
  });
  const timer=setTimeout(()=>{used=true;server.close();server.closeAllConnections()},ttl);
  server.on('close',()=>clearTimeout(timer));
  server.on('error',()=>clearTimeout(timer));
  return server;
}

export function page(id,key){
  if(!/^[a-f0-9]{24}$/.test(id))deny();
  const nonce=randomBytes(24).toString('base64');
  const active=typeof key==='string'&&/^[a-zA-Z0-9+/=]{520,640}$/.test(key);
  const form=active?`<h1>ربط مفتاح NVIDIA</h1>
  <p>الصق مفتاح NVIDIA Build هنا. يتشفّر داخل المتصفح ويصل لمستقبِل مؤقت على خادم لورد للتحقق منه وحفظه في OmniRoute.</p>
  <form autocomplete="off"><label for="key" dir="ltr">NVIDIA API Key</label>
  <input id="key" type="password" dir="ltr" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="254" required placeholder="nvapi-…">
  <button disabled>إرسال المفتاح مرة واحدة</button></form>
  <p role="status" aria-live="polite">لا تدخل كلمة مرور حسابك. الخانة صالحة لجلسة واحدة.</p>
  <script nonce="${nonce}">
  const form=document.querySelector('form'),btn=document.querySelector('button'),field=document.getElementById('key'),note=document.querySelector('[role=status]');
  addEventListener('pagehide',()=>form.reset());
  form.onsubmit=async e=>{
    e.preventDefault();
    if(btn.disabled)return;
    if(!/^nvapi-[a-zA-Z0-9_-]{24,248}$/.test(field.value.trim())){note.textContent='راجع صيغة المفتاح. لازم يبدأ بـ nvapi-';return}
    btn.disabled=true;
    const raw=new TextEncoder().encode(field.value.trim());
    form.reset();
    note.textContent='جاري الإرسال…';
    try{
      const pub=await crypto.subtle.importKey('spki',Uint8Array.from(atob('${key}'),c=>c.charCodeAt(0)),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
      const data=new Uint8Array(await crypto.subtle.encrypt({name:'RSA-OAEP'},pub,raw));
      raw.fill(0);
      const res=await fetch('/api/setup/nvidia',{method:'POST',redirect:'error',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({box:btoa(String.fromCharCode(...data))})});
      if(!res.ok||!(await res.json()).ok)throw Error();
      form.remove();
      note.textContent='تم الاستلام. ارجع للمحادثة لتأكيد نتيجة الربط والاختبار.';
    }catch{note.textContent='تعذّر تأكيد الاستلام. ارجع للمحادثة من غير إعادة الإرسال.'}
    finally{raw.fill(0)}
  };
  if(window.isSecureContext&&crypto.subtle)btn.disabled=false;
  </script>`:`<h1>تجهيز ربط NVIDIA</h1><p>الخانة مقفولة. يفتحها مشغّل الخادم لجلسة واحدة فقط.</p><code dir="ltr">${id}</code>`;
  return {nonce,body:`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Lord AI · NVIDIA</title><style nonce="${nonce}">
  *{box-sizing:border-box}body{margin:0;background:#101729;color:#eef3ff;padding:8vh 5%;font:17px/1.8 system-ui}
  main{max-width:29rem;margin:auto;padding:clamp(20px,5vw,34px);background:#19243b;border:1px solid #364865;border-radius:24px}
  b{color:#86e9cc}h1{font-size:1.55rem;margin:12px 0}p{color:#c8d7ee}label{display:block;text-align:left}
  input,button{width:100%;padding:14px;border:1px solid #526386;font:inherit;border-radius:12px;margin-top:10px}
  button{background:#86e9cc;font-weight:700;cursor:pointer;color:#0d2421}button:disabled{opacity:.55}code{overflow-wrap:anywhere}</style>
  <main><b dir="ltr">Lord AI</b>${form}</main></html>`};
}

// No shell variables, argv, terminal, logs, files or database for the input.
// Only an anonymous OS pipe into the router's single-purpose importer.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(!fstatSync(1).isFIFO()||process.stdout.isTTY||process.getuid()===0)deny();
    process.umask(0o077);
    const path=address('/srv/agent-platform/web-data',process.argv[2]);
    process.stdout.on('error',()=>process.exit(1));
    const srv=receiver(bytes=>new Promise((ok,no)=>process.stdout.write(bytes,e=>e?no(e):ok())));
    srv.on('error',()=>{process.exitCode=1;console.error('Receiver unavailable')});
    srv.listen(path,()=>console.error('Receiver ready for 20 minutes'));
  }catch{console.error('Receiver unavailable');process.exitCode=1}
}
