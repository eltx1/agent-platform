import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {appProviders,googleApps,oauthApps,tokenApps,registration,readApp,tokenGrant} from './app-connections.mjs';
import {googleScopes,googleIdentity,googleCreates} from './google-create.mjs';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const random=()=>randomBytes(32).toString('base64url');
const hash=x=>createHash('sha256').update(x).digest();
const providerNames=['gmail','drive','github'];
const gmail='https://gmail.googleapis.com/gmail/v1/users/me/messages';
const drive='https://www.googleapis.com/drive/v3/files';
const github='https://api.github.com';
const googleToken='https://oauth2.googleapis.com/token';
const ghBase='https://github.com/login/oauth/';
const exportsFor={'application/vnd.google-apps.document':'text/plain','application/vnd.google-apps.spreadsheet':'text/csv','application/vnd.google-apps.presentation':'text/plain'};
const supported=[...Object.keys(exportsFor),'text/plain','text/csv','text/markdown','application/json'];
const validRepo=v=>typeof v==='string'&&/^[a-z0-9-]{1,39}\/[\w.-]{1,100}$/i.test(v)&&!v.includes('/.');
function filePath(v){
  if(typeof v!=='string'||v.length>350||v.split('/').some(x=>!x||x.startsWith('.')||/[\\\x00-\x1f]/.test(x))||
     /(?:^|\/)(?:credentials|id_rsa|secrets?)(?:\.|$)|\.(?:pem|key|pfx|p12|env)$/i.test(v))fail();
  return v.split('/').map(encodeURIComponent).join('/');
}
function strings(v,max){
  if(typeof v!=='string'||v.length>max||!v.trim())fail();
  return v.trim();
}
// Gmail may omit a requested header or the entire metadata section.
function gmailHeader(message,name){
  const headers=message?.payload?.headers;
  if(!Array.isArray(headers))return '';
  for(const h of headers){
    if(typeof h?.name==='string'&&h.name.toLowerCase()===name&&typeof h.value==='string'&&h.value.trim())return h.value.trim();
  }
  return '';
}
export async function bounded(transport,url,options={},text=false,checkAccess=false){
  let denied=0;
  try{
    const r=await transport(url,{...options,redirect:'error',signal:AbortSignal.timeout(14000)});
    if(!r.ok){
      if(checkAccess&&(r.status===401||r.status===403))denied=r.status;
      await r.body?.cancel();throw Error();
    }
    let size=0;const chunks=[];
    for await(const c of r.body){
      if((size+=c.length)>2000000)fail(413,'too_large');
      chunks.push(c);
    }
    const body=Buffer.concat(chunks).toString('utf8');
    return text?body:JSON.parse(body);
  }catch(e){
    if(denied)fail(denied,denied===401?'reconnect':'access_denied');
    if(e.code==='too_large')throw e;fail(502,'external_failed');
  }
}
export function workSources(db,{origin,env=process.env,transport=fetch,registered=()=>null,googleRegistered=()=>null}){
  db.exec(`CREATE TABLE IF NOT EXISTS work_auth(
    state TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,session TEXT NOT NULL,
    provider TEXT NOT NULL,verifier TEXT NOT NULL,expires INTEGER NOT NULL,receipt TEXT,payload TEXT,UNIQUE(owner,provider));
    CREATE TABLE IF NOT EXISTS work_accounts(owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,credential TEXT NOT NULL,PRIMARY KEY(owner,provider));
    CREATE TABLE IF NOT EXISTS work_account_activity(
      owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,provider TEXT NOT NULL,
      connected INTEGER,accessed INTEGER,disconnected INTEGER,PRIMARY KEY(owner,provider));
    CREATE TRIGGER IF NOT EXISTS work_account_added AFTER INSERT ON work_accounts BEGIN
      INSERT OR REPLACE INTO work_account_activity(owner,provider,connected)
      VALUES(NEW.owner,NEW.provider,CAST(unixepoch('subsec')*1000 AS INTEGER));
    END;
    CREATE TRIGGER IF NOT EXISTS work_account_removed AFTER DELETE ON work_accounts
      WHEN EXISTS(SELECT 1 FROM users WHERE id=OLD.owner) BEGIN
      INSERT INTO work_account_activity(owner,provider,disconnected)
      VALUES(OLD.owner,OLD.provider,CAST(unixepoch('subsec')*1000 AS INTEGER))
      ON CONFLICT(owner,provider) DO UPDATE SET disconnected=excluded.disconnected;
    END`);
  const get=(q,...a)=>db.prepare(q).get(...a),run=(q,...a)=>db.prepare(q).run(...a);
  const send=(url,options)=>bounded(transport,url,options);
  const creates=googleCreates(send,db);
  const expire=()=>{creates.clear();run('DELETE FROM work_auth WHERE expires<=?',Date.now())};
  expire();
  const account=(o,p)=>get('SELECT credential FROM work_accounts WHERE owner=? AND provider=?',o,p)?.credential;
  // Record successful authorized requests only. Refresh, status screens,
  // public GitHub reads and local previews must not advance this clock.
  function accessed(o,p,raw){
    if(raw&&!run(`INSERT INTO work_account_activity(owner,provider,accessed)
      SELECT owner,provider,? FROM work_accounts WHERE owner=? AND provider=? AND credential=?
      ON CONFLICT(owner,provider) DO UPDATE SET accessed=excluded.accessed`,Date.now(),o,p,raw).changes)fail(409,'conflict');
  }
  function grantInfo(o,states){
    for(const {provider,connected,accessed,disconnected} of db.prepare(
      'SELECT provider,connected,accessed,disconnected FROM work_account_activity WHERE owner=?').all(o)){
      if(Object.hasOwn(states,provider))Object.assign(states[provider],{connected,accessed,disconnected});
    }
    for(const [p,state] of Object.entries(states)){
      if(!state.linked)continue;
      if(p==='github')state.permission='installation';
      else if(tokenApps.includes(p))state.permission='provider-token';
      else if(googleApps.includes(p)||oauthApps.includes(p)){
        const {scope,offline}=registration(p,env);
        state.scopes=[scope,...(offline?['offline_access']:[])];
      }else if(typeof state.create==='boolean')state.scopes=googleScopes(p,state.create);
    }
    return states;
  }
  function config(p){
    if(!providerNames.includes(p)&&!appProviders.includes(p))fail();
    const extra=registration(p,env);
    const gh=p==='github',prefix=extra.prefix||(gh?'LORD_GITHUB_APP':'LORD_GOOGLE');
    const app=gh?registered():extra.local||extra.prefix||env.LORD_GOOGLE_ID||env.LORD_GOOGLE_SECRET?null:googleRegistered();
    const client=app?.client||env[prefix+'_ID'],secret=app?.secret||env[prefix+'_SECRET'],key=env.LORD_CONNECTION_KEY;
    const configured=Boolean(!extra.disabled&&(extra.local||client&&secret)&&key?.length>=32&&origin.startsWith('https://'));
    // Google routes back through the existing registered Drive URI. The
    // random single-use state selects the service, never a callback parameter.
    return {gh,client,secret,configured,key,...extra,redirect:origin+'/api/sources/callback/'+(googleApps.includes(p)?'drive':p)};
  }
  function appStatus(o){
    return grantInfo(o,Object.fromEntries(appProviders.map(p=>[p,{configured:config(p).configured,linked:!!account(o,p),token:tokenApps.includes(p)}])));
  }
  function status(o){
    const result=Object.fromEntries(providerNames.map(p=>[p,{configured:config(p).configured,linked:!!account(o,p)}]));
    for(const p of ['drive','gmail'])if(result[p].configured&&result[p].linked){
      try{result[p].create=vault(o,p,account(o,p),false).create===true}
      catch{result[p].configured=false}
    }
    const app=registered();
    const slug=app?.slug||(result.github.configured?env.LORD_GITHUB_APP_SLUG:null);
    if(typeof slug==='string'&&/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug))
      result.github.install='https://github.com/apps/'+slug+'/installations/new';
    return grantInfo(o,result);
  }
  function vault(o,p,data,encrypt){
    const k=hash(config(p).key),b=encrypt?randomBytes(12):Buffer.from(data,'base64');
    const c=(encrypt?createCipheriv:createDecipheriv)('aes-256-gcm',k,b.subarray(0,12));
    c.setAAD(Buffer.from(JSON.stringify(['work-v1',o,p])));
    if(!encrypt)c.setAuthTag(b.subarray(12,28));
    const out=Buffer.concat([c.update(encrypt?JSON.stringify(data):b.subarray(28)),c.final()]);
    return encrypt?Buffer.concat([b,c.getAuthTag(),out]).toString('base64'):JSON.parse(out.toString());
  }
  function start(o,s,p,create){
    const {gh,client,redirect,configured,scope,base:custom,offline}=config(p);
    if(!configured)fail(503,'offline');
    if(create&&(gh||scope||!account(o,p)))fail(403,'forbidden');
    const state=random(),verifier=random();
    expire();
    // While receipt is null, payload describes the requested permission upgrade.
    run('INSERT OR REPLACE INTO work_auth VALUES(?,?,?,?,?,?,NULL,?)',hash(state).toString('hex'),o,hash(s).toString('hex'),p,verifier,Date.now()+600000,create?'create':null);
    const base=custom?custom+'authorize':gh?ghBase+'authorize':'https://accounts.google.com/o/oauth2/v2/auth';
    const params={client_id:client,redirect_uri:redirect,state,code_challenge:hash(verifier).toString('base64url'),code_challenge_method:'S256',
      ...(gh?{}:custom?{response_type:'code',scope:scope+(offline?' offline_access':''),prompt:'consent'}:
        {response_type:'code',scope:scope||googleScopes(p,create).join(' '),access_type:'offline',prompt:'consent select_account',include_granted_scopes:'false'})};
    return {url:base+'?'+new URLSearchParams(params)};
  }
  async function exchange(p,params,old,create=old?.create===true){
    const {gh,client,secret,scope,base,redirect}=config(p);
    const data=await bounded(transport,base?base+'token':gh?ghBase+'access_token':googleToken,{method:'POST',headers:{Accept:'application/json'},
      body:new URLSearchParams({client_id:client,client_secret:secret,...(base?{redirect_uri:redirect}:{}),...params})});
    if(!data.access_token||data.token_type?.toLowerCase()!=='bearer'||gh&&data.scope)fail(403,'scope');
    if(!gh&&(!old||data.scope!==undefined)){
      const granted=typeof data.scope==='string'?data.scope.trim().split(/\s+/):[];
      const expected=scope?[scope]:googleScopes(p,create);
      if(p==='onedrive'){
        for(let i=0;i<granted.length;i++)granted[i]=granted[i].replace(/^https:\/\/graph\.microsoft\.com\//i,'');
        const offline=granted.indexOf('offline_access');
        if(offline!==-1)granted.splice(offline,1);
      }
      if(granted.length!==expected.length||expected.some(scope=>!granted.includes(scope)))fail(403,'scope');
    }
    return {...(gh||create?{link:old?.link||random()}:{}),...(create?{create:true,email:old?.email}:{}),
      access:data.access_token,refresh:data.refresh_token||old?.refresh,expires:Date.now()+1000*(Number(data.expires_in)||3600)};
  }
  // The signed-in user types a one-time receipt in the original WebView.
  // No application cookie or bearer token crosses to the system browser.
  async function callback(p,q){
    const state=hash(strings(q.get('state'),100)).toString('hex'),code=strings(q.get('code'),4000);
    if(p==='drive'){
      const intended=get('SELECT provider FROM work_auth WHERE state=?',state)?.provider;
      if(googleApps.includes(intended))p=intended;
    }
    const {configured,redirect}=config(p);
    if(!configured||tokenApps.includes(p))fail(503,'offline');
    const row=get("UPDATE work_auth SET receipt='pending' WHERE state=? AND provider=? AND expires>? AND receipt IS NULL RETURNING *",state,p,Date.now());
    if(!row)fail(403,'forbidden');
    const create=!config(p).gh&&row.payload==='create';
    const before=create?await credentials(row.owner,p):null;
    const previous=create?await googleIdentity(p,vault(row.owner,p,before,false),send):null;
    const token=await exchange(p,{code,redirect_uri:redirect,grant_type:'authorization_code',code_verifier:row.verifier},undefined,create);
    if(create){
      const next=await googleIdentity(p,token,send);
      if(previous.id!==next.id||account(row.owner,p)!==before)fail(403,'identity');
      token.email=next.email;
    }
    const receipt=randomBytes(6).toString('hex').toUpperCase();
    if(!run("UPDATE work_auth SET payload=?,receipt=? WHERE state=? AND receipt='pending' AND expires>?",
      vault(row.owner,p,token,true),hash(receipt).toString('hex'),state,Date.now()).changes)fail(409,'conflict');
    return receipt;
  }
  const refreshing=new Map();
  async function credentials(o,p){
    const raw=account(o,p);
    if(!raw||!config(p).configured)fail(403,'forbidden');
    const data=vault(o,p,raw,false);
    if(tokenApps.includes(p)||data.expires>Date.now()+60000)return raw;
    if(!data.refresh)fail(401,'reconnect');
    if(!refreshing.has(raw))refreshing.set(raw,(async()=>{
      const next=await exchange(p,{grant_type:'refresh_token',refresh_token:data.refresh},data);
      const packed=vault(o,p,next,true);
      if(!run('UPDATE work_accounts SET credential=? WHERE owner=? AND provider=? AND credential=?',packed,o,p,raw).changes)fail(409,'conflict');
      return packed;
    })().finally(()=>refreshing.delete(raw)));
    return refreshing.get(raw);
  }
  async function application(o,s,d,valid){
    const p=d.provider,enabled=()=>valid()&&config(p).configured;
    if(!enabled())fail(403,'forbidden');
    if(d.action==='authorize'&&tokenApps.includes(p)){
      const grant=tokenGrant(p,d,env);
      // A disconnect or concurrent save during remote validation wins.
      if(account(o,p))fail(409,'conflict');
      const stamp=random();
      run('INSERT OR REPLACE INTO work_auth VALUES(?,?,?,?,?,?,NULL,NULL)',stamp,o,hash(s).toString('hex'),p,'',Date.now()+30000);
      try{
        await readApp(p,{},grant,{env,send});
        if(!enabled()||account(o,p)||!get('SELECT 1 FROM work_auth WHERE state=? AND expires>?',stamp,Date.now()))fail(409,'conflict');
        run('INSERT INTO work_accounts VALUES(?,?,?)',o,p,vault(o,p,grant,true));
        return {ok:true};
      }finally{run('DELETE FROM work_auth WHERE state=?',stamp)}
    }
    if(d.action!=='snapshot')fail();
    const raw=await credentials(o,p);
    if(!enabled()||account(o,p)!==raw)fail(409,'conflict');
    const data=await readApp(p,d,vault(o,p,raw,false),{env,send});
    if(!enabled()||account(o,p)!==raw)fail(409,'conflict');
    accessed(o,p,raw);
    return data;
  }
  async function action(o,s,d,valid=()=>true){
    const p=d.provider,{gh}=config(p);
    if(!valid()&&d.action!=='disconnect')fail(403,'forbidden');
    if(appProviders.includes(p)&&d.action!=='disconnect'&&!(oauthApps.includes(p)&&['connect','confirm'].includes(d.action)))
      return application(o,s,d,valid);
    if(d.action==='connect')return start(o,s,p,d.create===true);
    if(d.action==='disconnect'){
      creates.clear(o,p);
      run('DELETE FROM work_auth WHERE owner=? AND provider=?',o,p);
      run('DELETE FROM work_accounts WHERE owner=? AND provider=?',o,p);
      return {ok:true};
    }
    if(d.action==='confirm'){
      const row=get('DELETE FROM work_auth WHERE owner=? AND session=? AND provider=? AND expires>? AND receipt=? RETURNING payload',
        o,hash(s).toString('hex'),p,Date.now(),hash(strings(d.receipt,20).toUpperCase()).toString('hex'));
      if(!row?.payload)fail(403,'forbidden');
      creates.clear(o,p);
      run('INSERT OR REPLACE INTO work_accounts VALUES(?,?,?)',o,p,row.payload);
      return {ok:true};
    }
    const publicRead=gh&&!account(o,p)&&['browse','read'].includes(d.action);
    const raw=publicRead?null:await credentials(o,p);
    if(!gh&&['previewCreate','confirmCreate'].includes(d.action)){
      const receipt=await creates.action(o,hash(s).toString('hex'),d,vault(o,p,raw,false),()=>valid()&&account(o,p)===raw);
      if(d.action==='confirmCreate')accessed(o,p,raw);
      return receipt;
    }
    const headers={'User-Agent':'LordAI-Workspace',Accept:'application/json'};
    if(raw)headers.Authorization='Bearer '+vault(o,p,raw,false).access;
    async function read(url,text=false){
      const value=await bounded(transport,url,{headers},text,!!raw);
      if(!valid())fail(403,'forbidden');
      accessed(o,p,raw);
      return value;
    }
    // A saved grant is not proof that the user can still reach a service.
    // Check the linked provider only. No inbox contents, file names or
    // credentials are needed to verify Google access.
    if(d.action==='verify'){
      if(!valid())fail(403,'forbidden');
      if(gh){
        const check=await bounded(transport,github+'/user/installations?per_page=1',{headers},false,true);
        if(!valid()||account(o,p)!==raw)fail(409,'conflict');
        if(!Number.isSafeInteger(check.total_count)||check.total_count<0||!Array.isArray(check.installations))fail(502,'external_failed');
        accessed(o,p,raw);
        return {ok:true,installations:check.total_count};
      }
      const token=vault(o,p,raw,false);
      const identity=await googleIdentity(p,token,(url,options)=>bounded(transport,url,options,false,true));
      if(!valid()||account(o,p)!==raw)fail(409,'conflict');
      if(token.email&&token.email!==identity.email)fail(403,'identity');
      accessed(o,p,raw);
      return {ok:true,create:token.create===true};
    }
    if(d.action==='list'){
      const query=typeof d.query==='string'?d.query.trim().slice(0,180):'';
      if(gh){
        const page=d.page??1;
        if(!Number.isSafeInteger(page)||page<1||page>1000)fail();
        // Show only repositories granted to this GitHub App installation.
        // Never let the client supply a provider URL or an arbitrary cursor.
        if(d.installation===undefined){
          const data=await read(github+'/user/installations?per_page=30&page='+page);
          if(!Array.isArray(data.installations))fail(502,'external_failed');
          const items=data.installations.filter(x=>Number.isSafeInteger(x?.id)&&x.id>0&&!x.suspended_at&&
            typeof x.account?.login==='string').map(x=>({installation:x.id,name:x.account.login.slice(0,100)}));
          return {items,installations:true,more:page*30<data.total_count};
        }
        if(!Number.isSafeInteger(d.installation)||d.installation<1)fail();
        const data=await read(github+'/user/installations/'+d.installation+'/repositories?per_page=30&page='+page);
        if(!Array.isArray(data.repositories))fail(502,'external_failed');
        const items=data.repositories.filter(x=>validRepo(x?.full_name)).map(x=>({id:x.full_name,name:x.full_name}));
        return {items,more:page*30<data.total_count};
      }
      if(p==='drive'){
        const filter=query?" and name contains '"+query.replaceAll('\\','\\\\').replaceAll("'","\\'")+"'":'';
        const types=d.kind==='sheets'?['application/vnd.google-apps.spreadsheet']:d.kind==='docs'?['application/vnd.google-apps.document']:supported;
        const q='trashed = false and ('+types.map(x=>"mimeType = '"+x+"'").join(' or ')+')'+filter;
        const data=await read(drive+'?'+new URLSearchParams({q,fields:'files(id,name,mimeType)',pageSize:25,orderBy:'modifiedTime desc'}));
        return {items:data.files.map(({name,id})=>({name,id}))};
      }
      const list=await read(gmail+'?'+new URLSearchParams({q:query,maxResults:8}));
      return {items:await Promise.all((list.messages||[]).map(async({id})=>{
        if(!/^[a-f0-9]+$/i.test(id))fail();
        const item=await read(gmail+'/'+id+'?format=metadata&metadataHeaders=Subject&metadataHeaders=From');
        const name=[gmailHeader(item,'subject'),gmailHeader(item,'from')].filter(Boolean).join(' — ');
        return {id,name:name.slice(0,300)||'Gmail'};
      }))};
    }
    if(gh&&['browse','read'].includes(d.action)){
      if(!validRepo(d.repo))fail();
      const path=d.id?filePath(d.id):'';
      const data=await read(github+'/repos/'+d.repo+'/contents/'+path);
      if(Array.isArray(data))return {items:data.filter(x=>['dir','file'].includes(x.type)&&!x.name.startsWith('.')).slice(0,100)
        .map(({name,path,type})=>({id:path,name,directory:type==='dir'}))};
      if(data.type!=='file'||data.encoding!=='base64'||data.path!==d.id||data.size>24000||data.target)fail();
      return selection(d.repo+'/'+data.path+' @ '+data.sha,Buffer.from(data.content,'base64').toString('utf8'));
    }
    if(d.action!=='read'||typeof d.id!=='string'||!/^[-\w]{1,200}$/.test(d.id))fail();
    if(p==='drive'){
      const file=drive+'/'+d.id,info=await read(file+'?fields=name,mimeType');
      if(!supported.includes(info.mimeType))fail();
      const mime=exportsFor[info.mimeType];
      return selection(info.name,await read(file+(mime?'/export?mimeType='+encodeURIComponent(mime):'?alt=media'),true));
    }
    if(p!=='gmail')fail();
    const message=await read(gmail+'/'+d.id+'?format=full');
    function extract(part,depth=0){
      if(!part||depth>8||part.filename)return '';
      if(part.mimeType==='text/plain'&&part.body?.data)return Buffer.from(part.body.data,'base64url').toString('utf8');
      return (part.parts||[]).map(x=>extract(x,depth+1)).filter(Boolean).join('\n');
    }
    const subject=gmailHeader(message,'subject');
    const body=extract(message?.payload);
    return selection(subject||'Gmail',body||message?.snippet,!body);
  }
  async function repository(owner,repo,valid){
    if(!validRepo(repo)||!valid())fail(403,'forbidden');
    const raw=await credentials(owner,'github'),token=vault(owner,'github',raw,false);
    if(!token.link)fail(401,'reconnect');
    const guard=()=>{if(!valid()||account(owner,'github')!==raw)fail(403,'forbidden')};
    async function request(suffix,body){
      guard();
      const result=await bounded(transport,github+'/repos/'+repo+suffix,{method:body?'POST':'GET',
        headers:{Authorization:'Bearer '+token.access,Accept:'application/vnd.github+json','User-Agent':'LordAI-Workspace',
          'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
      guard();
      accessed(owner,'github',raw);
      return result;
    }
    return {request,account:hash(token.link).toString('hex')};
  }
  return {status,appStatus,action,callback,expire,repository};
}
function selection(name,content,partial=false){
  if(typeof content!=='string'||!content.trim()||/[\0\ufffd]/u.test(content))fail();
  return {name:String(name).slice(0,150),content:Buffer.from(content).subarray(0,23000).toString('utf8').replace(/\ufffd$/u,''),
    partial:partial||Buffer.byteLength(content)>23000};
}
