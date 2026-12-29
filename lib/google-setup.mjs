import {randomBytes,createCipheriv,createDecipheriv,createHash,createHmac} from 'node:crypto';
import {googleScopes} from './google-create.mjs';

const site='https://lordai.net';
const hash=v=>createHash('sha256').update(v).digest('hex');
const reject=()=>{throw Object.assign(Error('Setup rejected'),{status:403,code:'forbidden'})};

export function googleSetup(db,{origin,env=process.env,now=Date.now}){
  db.exec('CREATE TABLE IF NOT EXISTS google_registration(slot INTEGER PRIMARY KEY CHECK(slot=1), sealed BLOB NOT NULL)');
  const row=()=>db.prepare('SELECT sealed FROM google_registration WHERE slot=1').get();
  const manual=()=>Boolean(env.LORD_GOOGLE_ID||env.LORD_GOOGLE_SECRET);
  const ready=()=>origin===site&&env.LORD_CONNECTION_KEY?.length>=32;
  const key=()=>createHmac('sha256',env.LORD_CONNECTION_KEY).update('google-registration-v1:'+site).digest();
  const pending=new Map();
  function client(){
    if(!ready()||manual())return null;
    const r=row();
    if(!r)return null;
    try{
      const b=Buffer.from(r.sealed),c=createDecipheriv('aes-256-gcm',key(),b.subarray(0,12));
      c.setAuthTag(b.subarray(12,28));
      return JSON.parse(Buffer.concat([c.update(b.subarray(28)),c.final()]).toString());
    }catch{return null}
  }
  function start(owner,session){
    if(!owner||!session)reject();
    const nonce=randomBytes(24).toString('base64');
    if(ready()&&(client()||env.LORD_GOOGLE_ID&&env.LORD_GOOGLE_SECRET))
      return page(nonce,'Configuration saved. Test each connection in Work tools.','تم حفظ الإعدادات. اختبر ربط كل خدمة من أدوات العمل.');
    if(!ready()||manual()||row())
      return page(nonce,'Check the server configuration. Existing settings cannot be replaced here.','راجع إعدادات الخادم. لا يمكن استبدال البيانات المحفوظة هنا.');
    for(const [k,v] of pending)if(v.until<=now())pending.delete(k);
    if(pending.size>=40)reject();
    const state=randomBytes(32).toString('hex');
    pending.set(hash(state),{owner,session:hash(session),until:now()+900000});
    return page(nonce,'Enable the Gmail and Drive APIs. Create a Web application client in Google Auth Platform and register both redirect URIs. Configure consent and add test users. Google sign-in stays separate.',
      'فعّل واجهتي Gmail وDrive. أنشئ عميل ويب وأضف عنواني العودة، واضبط الموافقة وحسابات الاختبار. الإعداد مستقل عن تسجيل الدخول بجوجل.',state);
  }
  function finish(owner,session,data){
    if(!owner||!session||!ready()||manual()||row()||typeof data?.state!=='string'||!/^[a-f0-9]{64}$/.test(data.state))reject();
    const id=hash(data.state),p=pending.get(id);
    if(!p||p.owner!==owner||p.session!==hash(session)||p.until<=now())reject();
    pending.delete(id);
    const {client,secret}=data;
    if(data.approved!==true||Object.keys(data).some(k=>!['client','secret','state','approved'].includes(k))||
       typeof client!=='string'||!/^[0-9]{1,32}-[a-zA-Z0-9_-]{8,150}\.apps\.googleusercontent\.com$/.test(client)||
       typeof secret!=='string'||!/^[A-Za-z0-9_-]{20,256}$/.test(secret))reject();
    const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(),iv);
    const sealed=Buffer.concat([c.update(JSON.stringify({client,secret})),c.final()]);
    db.prepare('INSERT INTO google_registration(slot,sealed) VALUES(1,?)').run(Buffer.concat([iv,c.getAuthTag(),sealed]));
    pending.clear();
  }
  return {start,finish,client};
}

function page(nonce,en,ar,state){
  const scopes=['gmail','drive'].map(p=>googleScopes(p,true));
  const list=items=>items.map(s=>'<code>'+s+'</code>').join('');
  const form=state?`
    <p><a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">Google Auth Platform · Clients</a></p>
    <p>Approve only a client you control. Changes after saving require server administration.</p>
    <p lang="ar" dir="rtl">استخدم بيانات تطبيق تملكه فقط. بعد الحفظ، التغيير يتطلب إدارة الخادم. لا تدخل كلمة مرور حسابك.</p>
    <form autocomplete="off" method="post">
      <label>OAuth Client ID<input id="client" required maxlength="210" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
      <label>OAuth Client Secret<input id="secret" type="password" required minlength="20" maxlength="256" autocomplete="new-password" spellcheck="false"></label>
      <label><input type="checkbox" id="approve" required> I verified this app and both redirects · راجعت التطبيق وعنوانَي العودة</label>
      <button disabled>Save once · حفظ لمرة واحدة</button>
    </form>
    <p role="status"></p>
    <script nonce="@nonce">
      const form=document.querySelector('form'),submit=form.querySelector('button');
      const client=document.getElementById('client'),secret=document.getElementById('secret');
      const approve=document.getElementById('approve');
      addEventListener('pagehide',()=>form.reset());
      form.onsubmit=async event=>{
        event.preventDefault();
        if(submit.disabled||!approve.checked)return;
        submit.disabled=true;
        const body=JSON.stringify({state:'@state',approved:true,client:client.value.trim(),secret:secret.value.trim()});
        form.reset();
        try{
          const r=await fetch('/api/admin/google-setup',{method:'POST',credentials:'same-origin',redirect:'error',
            headers:{'Content-Type':'application/json'},body});
          if(!r.ok||!(await r.json()).ok)throw Error();
          location.replace('/api/admin/google-setup');
        }catch{
          document.querySelector('[role=status]').textContent='Save unconfirmed. Reload to check your settings. · تعذر تأكيد الحفظ. أعد تحميل الصفحة لمراجعة الحالة.';
        }
      };
      submit.disabled=false;
    </script>`.replace('@state',state):'';
  const body=`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Lord AI · Google</title>
    <style nonce="@nonce">body{max-width:38rem;margin:5vh auto;padding:0 5%;background:#101526;color:#f8fafc;font:16px/1.55 system-ui}
      code,label{display:block;margin:10px 0;overflow-wrap:anywhere}code,a{color:#accaff}
      input:not([type=checkbox]),button{box-sizing:border-box;width:100%;font:inherit;padding:10px;border:0;border-radius:10px}
      button{background:#b7cbff;color:#101526;font-weight:600}form{margin:24px 0}</style>
    <main><h1>Lord AI · Gmail &amp; Drive</h1><p>EN_TEXT</p><p dir="rtl" lang="ar">AR_TEXT</p>
    <strong>Authorized redirect URIs · روابط العودة</strong>REDIRECTS
    <strong>Read access · القراءة</strong>READ_SCOPES
    <section dir="rtl" lang="ar"><h2>تجهيز القراءة للمستخدمين</h2>
      <p>راجع المشروع المحدد أعلى كل صفحة. اختر مشروع عميل OAuth المستخدم فعلًا. عنوانا العودة أعلاه للربط المحفوظ. للربط المؤقت عبر Firebase راجع مشروع تسجيل الدخول نفسه.</p>
      <p><a target="_blank" rel="noopener noreferrer" href="https://console.cloud.google.com/apis/library/gmail.googleapis.com">Gmail API</a> ·
      <a target="_blank" rel="noopener noreferrer" href="https://console.cloud.google.com/apis/library/drive.googleapis.com">Drive API</a></p>
      <p>راجع <a target="_blank" rel="noopener noreferrer" href="https://console.cloud.google.com/auth/branding">هوية التطبيق</a> وسياسة الخصوصية و<a target="_blank" rel="noopener noreferrer" href="https://console.cloud.google.com/auth/audience">الجمهور وحسابات الاختبار</a>.
      طابق <a target="_blank" rel="noopener noreferrer" href="https://console.cloud.google.com/auth/scopes">صلاحيات البيانات</a> مع الخدمات المفعّلة، وراجع
      <a target="_blank" rel="noopener noreferrer" href="https://console.cloud.google.com/auth/verification">حالة التحقق</a> قبل الإتاحة العامة. لا تضف صلاحيات إنشاء لاختبار القراءة.</p>
      <p>جرّب البحث بحساب اختبار لكل خدمة. نجاح تسجيل الدخول وحده لا يؤكد وصول لورد للملفات أو البريد.</p></section>
    <strong>Optional extra permissions · صلاحيات إضافية اختيارية</strong>EXTRA_SCOPES
    <p>Each user authorizes each service separately. Gmail compose includes sending permission. Lord AI only creates unsent drafts and new Drive text files after confirmation.</p>
    <p dir="rtl" lang="ar">كل مستخدم يربط كل خدمة بنفسه. تفويض المسودات يشمل الإرسال، ولورد يحفظ مسودات بلا إرسال وينشئ ملفات نصية جديدة بعد التأكيد فقط.</p>
    FORM_HTML<a href="/">Back to Lord AI · العودة للمنصة</a></main></html>`
    .replace('EN_TEXT',en).replace('AR_TEXT',ar)
    .replace('REDIRECTS',list(['gmail','drive'].map(p=>site+'/api/sources/callback/'+p)))
    .replace('READ_SCOPES',list(scopes.map(s=>s[0]))).replace('EXTRA_SCOPES',list(scopes.map(s=>s[1])))
    .replace('FORM_HTML',form).replaceAll('@nonce',nonce);
  return {nonce,body};
}
