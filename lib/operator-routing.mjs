// One-shot maintenance for a pre-existing installation. Never imported by
// the web process. No automatic changes on startup or during a deployment.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';

const requireState=ok=>{if(!ok)throw Error('unexpected state')};
const digest=obj=>createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0,20);

// Promote two existing entries in a flat combo. Preserve all model metadata,
// ID pins, weights, and the relative order of all remaining entries.
export function reorder(combo,first,second,undo=false){
  const {models,strategy}=combo;
  requireState(combo.name==='chat'&&Array.isArray(models)&&models.length>second&&
    Number.isInteger(first)&&Number.isInteger(second)&&first>0&&first<second&&
    models.every(m=>m.kind==='model'&&m.model&&m.id)&&new Set(models.map(m=>m.id)).size===models.length);
  const entries=[...models];
  if(undo){
    requireState(strategy==='priority');
    const [a,b]=entries.splice(0,2);
    entries.splice(first,0,a);
    entries.splice(second,0,b);
  }else{
    requireState(strategy==='cost-optimized');
    const [b]=entries.splice(second,1);
    const [a]=entries.splice(first,1);
    entries.unshift(a,b);
  }
  const lead=undo?models:entries;
  requireState(lead[0].model.startsWith('agy/')&&lead[1].model.startsWith('openai/')&&
    lead.slice(2).some(m=>m.model.startsWith('cf/')));
  return {models:entries,strategy:undo?'cost-optimized':'priority'};
}

export async function editChat(password,args,send=fetch){
  const [mode,x,y,expected]=args;
  requireState(password&&['check','apply','undo'].includes(mode)&&args.length===(mode==='check'?3:4));
  const origin='http://127.0.0.1:20128';
  const headers={'Content-Type':'application/json',Origin:origin};
  async function request(path,method='GET',body){
    const res=await send(origin+'/api/'+path,{method,headers:{...headers},redirect:'error',
      signal:AbortSignal.timeout(10000),body:body&&JSON.stringify(body)});
    if(!res.ok)throw Error(method+' '+res.status);
    return res;
  }
  const login=await request('auth/login','POST',{password});
  const cookie=login.headers.getSetCookie().find(v=>v.startsWith('auth_token='))?.split(';')[0];
  await login.body?.cancel();
  requireState(cookie&&cookie.length>11);
  headers.Cookie=cookie;
  async function read(){
    const {combos}=await (await request('combos')).json();
    const rows=combos.filter(c=>c.name==='chat');
    requireState(rows.length===1&&/^[\w-]{1,128}$/.test(rows[0].id));
    return rows[0];
  }
  const current=await read();
  const snapshot=({id,strategy,models})=>({id,strategy,models});
  const before=digest(snapshot(current));
  const next=reorder(current,Number(x),Number(y),mode==='undo');
  const preview=({strategy,models})=>({strategy,count:models.length,first:models[0].model,second:models[1].model});
  if(mode==='check')return {before,proposed:preview(next)};
  requireState(before===expected);
  const changed=await request('combos/'+current.id,'PUT',next);
  await changed.body?.cancel();
  const saved=await read();
  requireState(isDeepStrictEqual(snapshot(saved),{id:current.id,...next}));
  return {saved:preview(saved),revision:digest(snapshot(saved))};
}

// Only adopt the dedicated agent combo on an untouched, enabled catalog.
// Run under the web service account after confirming both aliases on its key.
export function alignAgent(db,mode){
  requireState(['check','apply','undo'].includes(mode));
  db.exec('BEGIN IMMEDIATE');
  try{
    const one=q=>db.prepare(q).get();
    const undo=mode==='undo';
    const {version}=one('SELECT version FROM ai_version WHERE n=1');
    requireState(version===(undo?1:0)&&one("SELECT 1 FROM ai_providers WHERE name='Gateway' AND enabled=1")&&
      one("SELECT 1 FROM ai_models WHERE route='chat' AND provider='Gateway' AND enabled=1")&&
      !one('SELECT 1 FROM ai_overrides LIMIT 1'));
    const rows=db.prepare("SELECT plan,route FROM ai_access WHERE channel='agent' AND enabled=1 ORDER BY plan").all();
    requireState(rows.length&&rows.every(r=>r.route===(undo?'agent':'chat')));
    const tag='agent-routing-'+digest(rows.map(r=>r.plan));
    if(undo){
      requireState(db.prepare("SELECT 1 FROM audit WHERE actor='operator' AND action='ai-align' AND target=?").get(tag));
      db.exec("UPDATE ai_access SET route='chat' WHERE channel='agent' AND enabled=1");
      db.exec("DELETE FROM ai_models WHERE route='agent' AND provider='Gateway' AND vision=0 AND enabled=1 AND input IS NULL AND output IS NULL");
    }else{
      requireState(!one("SELECT 1 FROM ai_models WHERE route='agent'"));
      if(mode==='apply'){
        db.exec("INSERT INTO ai_models VALUES ('agent','Gateway',1,0,NULL,NULL)");
        db.exec("UPDATE ai_access SET route='agent' WHERE channel='agent' AND enabled=1");
      }
    }
    if(mode!=='check'){
      db.exec('UPDATE ai_version SET version=version+1 WHERE n=1');
      db.prepare("INSERT INTO audit(actor,action,target,created) VALUES('operator',?,?,?)")
        .run(undo?'ai-revert':'ai-align',tag,Date.now());
    }
    db.exec('COMMIT');
    return {mode,plans:rows.length,route:undo||mode==='check'?'chat':'agent'};
  }catch(e){db.exec('ROLLBACK');throw e}
}

if(process.argv[1]==='-'||process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv[1]==='-'){
      console.log(await editChat(process.env.INITIAL_PASSWORD,process.argv.slice(2)));
    }else{
      const {DatabaseSync}=await import('node:sqlite');
      const db=new DatabaseSync('/srv/agent-platform/web-data/workspace.sqlite');
      try{console.log(alignAgent(db,process.argv[2]))}finally{db.close()}
    }
  }catch(e){
    console.error(/^(GET|POST|PUT) [0-9]{3}$/.test(e.message)?e.message:'Routing check failed');
    process.exitCode=1;
  }
}
