import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const hash=s=>createHash('sha256').update(s).digest();
const github='https://github.com/login/oauth/';
const api='https://api.github.com';
export function connections(db,{origin,client=process.env.GITHUB_OAUTH_ID,secret=process.env.GITHUB_OAUTH_SECRET,transport=fetch}){
  db.exec('CREATE TABLE IF NOT EXISTS gh_login(state TEXT PRIMARY KEY,owner TEXT,session TEXT,verifier TEXT,expires INTEGER);'+
    'CREATE TABLE IF NOT EXISTS gh_accounts(owner TEXT PRIMARY KEY REFERENCES users(id),login TEXT,credential TEXT);');
  const configured=Boolean(client&&secret&&origin.startsWith('https://'));
  const redirect=origin+'/api/links/github';
  const account=owner=>db.prepare('SELECT * FROM gh_accounts WHERE owner=?').get(owner);
  function start(owner,session){
    if(!configured)fail(503,'offline');
    const state=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM gh_login WHERE expires<=? OR owner=?').run(Date.now(),owner);
    db.prepare('INSERT INTO gh_login VALUES(?,?,?,?,?)').run(hash(state).toString('hex'),owner,hash(session).toString('hex'),verifier,Date.now()+300000);
    return {url:github+'authorize?'+new URLSearchParams({client_id:client,redirect_uri:redirect,state,scope:'read:user',code_challenge:hash(verifier).toString('base64url'),code_challenge_method:'S256'})};
  }
  async function query(url,options={}){
    try{
      const response=await transport(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!response.ok)fail(502,'external_failed');
      const data=[];let size=0;
      for await(const part of response.body){if((size+=part.length)>2000000)fail(413,'too_large');data.push(part)}
      return JSON.parse(Buffer.concat(data).toString());
    }catch{fail(502,'external_failed')}
  }
  const headers=token=>({'User-Agent':'LordAI-tools',Accept:'application/json',...(token?{Authorization:'Bearer '+token}:{})});
  const key=()=>hash('Lord AI private GitHub v1'+secret);
  const aad=owner=>Buffer.from('github:'+owner);
  function seal(owner,token){
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);
    cipher.setAAD(aad(owner));
    const bytes=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64');
  }
  function open(owner,data){
    const raw=Buffer.from(data,'base64'),cipher=createDecipheriv('aes-256-gcm',key(),raw.subarray(0,12));
    cipher.setAAD(aad(owner));cipher.setAuthTag(raw.subarray(12,28));
    return Buffer.concat([cipher.update(raw.subarray(28)),cipher.final()]).toString('utf8');
  }
  async function finish(owner,session,q){
    const state=q.get('state'),code=q.get('code');
    if(!configured||!state||!code||code.length>200)fail();
    const login=db.prepare('DELETE FROM gh_login WHERE state=? AND owner=? AND session=? AND expires>? RETURNING verifier')
      .get(hash(state).toString('hex'),owner,hash(session).toString('hex'),Date.now());
    if(!login)fail(403,'forbidden');
    const data=await query(github+'access_token',{method:'POST',headers:headers(),body:new URLSearchParams({client_id:client,client_secret:secret,redirect_uri:redirect,code_verifier:login.verifier,code})});
    if(!data.access_token||data.token_type!=='bearer'||String(data.scope||'').split(',').some(x=>x&&x.trim()!=='read:user'))fail(403,'forbidden');
    const user=await query(api+'/user',{headers:headers(data.access_token)});
    if(!/^[\w-]{1,50}$/.test(user.login))fail();
    db.prepare('INSERT OR REPLACE INTO gh_accounts VALUES(?,?,?)').run(owner,user.login,seal(owner,data.access_token));
  }
  async function action(owner,session,d){
    if(d.action==='connect')return start(owner,session);
    if(d.action==='disconnect'){
      db.prepare('DELETE FROM gh_login WHERE owner=?').run(owner);
      db.prepare('DELETE FROM gh_accounts WHERE owner=?').run(owner);return {ok:true};
    }
    if(d.action==='issues'){
      if(typeof d.repo!=='string'||!/^[\w-]{1,40}\/[\w.-]{1,100}$/.test(d.repo)||/\/\.{1,2}$/.test(d.repo))fail();
      const items=await query(api+'/repos/'+d.repo+'/issues?per_page=15&state=open',{headers:headers()});
      return {items:items.map(i=>({name:'#'+i.number+' '+String(i.title).slice(0,240),url:'https://github.com/'+d.repo+'/issues/'+Number(i.number)}))};
    }
    if(d.action==='repos'){
      const row=account(owner);if(!configured||!row)fail(403,'forbidden');
      const repos=await query(api+'/user/repos?visibility=public&per_page=30&sort=updated',{headers:headers(open(owner,row.credential))});
      return {items:repos.filter(r=>!r.private).map(r=>({name:r.full_name}))};
    }
    fail();
  }
  return {finish,action,status:owner=>({configured,login:account(owner)?.login??null})};
}
