import {randomBytes,createCipheriv,createDecipheriv,createHash,createHmac} from 'node:crypto';
import {bounded} from './work-sources.mjs';

const owner=224790819; // eltx1, pinned by immutable GitHub account ID
const route='/api/admin/github-setup';
const hash=s=>createHash('sha256').update(s).digest('hex');
const reject=()=>{throw Object.assign(Error('Setup rejected'),{code:'forbidden',status:403})};
const escape=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
const page=(title,en,ar,action='')=>'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lord AI · GitHub</title>'+
  '<style>body{font:17px/1.65 system-ui,sans-serif;background:#101526;color:#f8fafc;margin:8vh auto;padding:0 6%;max-width:35rem}h1{line-height:1.2;font-size:1.65rem}p{color:#d4dcec}p[dir]{font-size:1.12rem}a{color:#accaff}button{padding:14px 20px;border:0;border-radius:12px;background:#b7cbff;color:#101526;font:inherit;font-weight:600;cursor:pointer}form{margin:2em 0}</style>'+
  '<main><strong>Lord AI · GitHub</strong><h1>'+title+'</h1><p>'+en+'</p><p lang="ar" dir="rtl">'+ar+'</p>'+action+
  '<a href="/">Return to Lord AI · العودة للمنصة</a></main></html>';

export function githubSetup(db,{origin,env=process.env,transport=fetch,now=Date.now}){
  db.exec('CREATE TABLE IF NOT EXISTS github_registration(slot INTEGER PRIMARY KEY CHECK(slot=1), sealed BLOB NOT NULL)');
  const row=()=>db.prepare('SELECT sealed FROM github_registration WHERE slot=1').get();
  const manual=()=>!!(env.LORD_GITHUB_APP_ID||env.LORD_GITHUB_APP_SECRET);
  const ready=()=>origin==='https://lordai.net'&&env.LORD_CONNECTION_KEY?.length>=32;
  const key=()=>createHmac('sha256',env.LORD_CONNECTION_KEY).update('github-registration-v1:'+origin).digest();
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
  function start(session){
    if(!session)reject();
    if(!ready()||manual()||row()){
      if(ready()&&client()&&!client().development)
        return page('Review GitHub permissions','To use development tasks, update Contents and Pull requests to Read and write, approve the new installation permissions and reconnect.','لتشغيل مهام البرمجة فعّل القراءة والكتابة للمحتوى وطلبات الدمج، ووافق على التحديث في التثبيت وأعد الربط.',
          '<p><a href="https://github.com/settings/apps/'+client().slug+'/permissions">GitHub permissions</a></p>');
      if(ready()&&(client()||env.LORD_GITHUB_APP_ID&&env.LORD_GITHUB_APP_SECRET))
        return page('Registration saved','Users can now select repositories and authorize their own accounts.','تم حفظ التسجيل. يقدر كل مستخدم دلوقتي يختار المستودعات ويربط حسابه من أدوات العمل.');
      return page('Setup unavailable','Review server configuration before continuing.','راجع إعدادات الخادم. لن يتم استبدال أي إعداد محفوظ.');
    }
    for(const [id,p] of pending)if(p.until<=now())pending.delete(id);
    if(pending.size>=20)reject();
    const state=randomBytes(32).toString('hex');
    pending.set(hash(state),{session:hash(session),until:now()+900000});
    const manifest={name:'Lord AI Workspace',url:origin+'/',public:true,
      description:'Prepare reviewed changes and pull requests on selected repositories with Lord AI.',
      redirect_url:origin+route+'/return',callback_urls:[origin+'/api/sources/callback/github'],
      hook_attributes:{active:false,url:origin+'/api/github-disabled-hook'},
      default_permissions:{contents:'write',pull_requests:'write',metadata:'read'},default_events:[],request_oauth_on_install:false};
    return page('Register Lord AI with GitHub',
      'Continue as eltx1 within 15 minutes. This creates a public GitHub App with write access to repository contents and pull requests and read access to metadata. Each user chooses repositories separately. No repository is connected here.',
      'كمّل بحساب eltx1 خلال ١٥ دقيقة. التطبيق متاح للمستخدمين بصلاحية تعديل الملفات وإنشاء طلبات دمج وقراءة بيانات المستودع. كل مستخدم هيختار مستودعاته بنفسه. التسجيل وحده مش بيربط أي مستودع.',
      '<form method="post" action="https://github.com/settings/apps/new?state='+state+'"><input type="hidden" name="manifest" value="'+escape(JSON.stringify(manifest))+'"><button>Continue to GitHub · متابعة</button></form>');
  }
  async function finish(session,params,stillAdmin){
    const state=params.get('state'),code=params.get('code');
    if(!session||!ready()||manual()||row()||!stillAdmin()||params.getAll('state').length!==1||params.getAll('code').length!==1||
      !/^[a-f0-9]{64}$/.test(state)||!/^[a-zA-Z0-9_-]{10,200}$/.test(code))reject();
    const id=hash(state),p=pending.get(id);
    if(!p||p.session!==hash(session)||p.until<=now())reject();
    pending.delete(id);
    const r=await bounded(transport,'https://api.github.com/app-manifests/'+code+'/conversions',{
      method:'POST',headers:{Accept:'application/vnd.github+json','User-Agent':'LordAI-Workspace'}});
    if(!stillAdmin()||p.until<=now()||row()||manual()||r?.owner?.id!==owner||
      ![origin,origin+'/'].includes(r.external_url)||r.permissions?.contents!=='write'||r.permissions.pull_requests!=='write'||
      Object.entries(r.permissions).some(([k,v])=>!['contents','metadata','pull_requests'].includes(k)||v!==(k==='metadata'?'read':'write'))||
      typeof r.slug!=='string'||!/^[a-z0-9-]{1,100}$/.test(r.slug)||typeof r.client_id!=='string'||
      !/^[A-Za-z0-9._-]{8,128}$/.test(r.client_id)||typeof r.client_secret!=='string'||r.client_secret.length<20)reject();
    // Only the OAuth pair is needed. Discard the private key and webhook secret.
    const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(),iv);
    const encrypted=Buffer.concat([c.update(JSON.stringify({client:r.client_id,secret:r.client_secret,slug:r.slug,development:true})),c.final()]);
    db.prepare('INSERT INTO github_registration(slot,sealed) VALUES(1,?)').run(Buffer.concat([iv,c.getAuthTag(),encrypted]));
    pending.clear();
  }
  return {start,finish,client};
}
