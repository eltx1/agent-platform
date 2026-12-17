import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
const deny=()=>{throw Object.assign(Error('forbidden'),{status:403,code:'forbidden'})};
const keyOf=id=>createHash('sha256').update('lord-runtime-v1:'+id).digest('hex');
// Explicit page-reader directive in the owner's task only. Never derive a
// navigation from a document, model reply, project memory or another tab.
export function pageRequest(title){
  if(typeof title!=='string')return null;
  const match=/^(Read page|اقرأ الصفحة) (https:\/\/[^\s\\?#@]{3,700})\r?\n([^\0]{1,1200})$/iu.exec(title);
  if(!match||!match[3].trim())return null;
  try{
    const url=new URL(match[2]),host=url.hostname;
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.href.length>800||
       !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(host)||isIP(host)||/\.(?:localhost|local|internal|onion|invalid|test|home|lan)$/.test(host)||
       /(?:password|access[_-]?token|secret|auth(?:orize)?|reset|login|sign[_-]?in)/i.test(decodeURIComponent(url.pathname)))return null;
    return {url:url.href,question:match[3].trim(),ar:match[1].startsWith('ا')};
  }catch{return null}
}
export function agentPolicy(db,{key,product,ai,live}){
  const probes=new Map(),nonces=new Map(),calls=new Map();
  const one=(q,...args)=>db.prepare(q).get(...args);
  function current(hash){
    return db.prepare("SELECT t.* FROM ai_tasks t JOIN agent_jobs j ON j.id=t.job AND j.owner=t.owner WHERE j.state='running'").all()
      .find(row=>keyOf(row.owner)===hash);
  }
  function pending(owner,job){
    return one("SELECT id,detail,expires FROM task_reviews WHERE kind='tool' AND job=? AND owner=? AND state='pending' AND expires>?",job,owner,Date.now())??null;
  }
  async function serve(req){
    if(!live||!key||req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='127.0.0.1:24417'||req.headers.origin||req.headers['x-forwarded-for']||req.headers.cookie)deny();
    const chunks=[];let size=0;
    for await(const part of req){if((size+=part.length)>24000)deny();chunks.push(part)}
    const data=Buffer.concat(chunks),expected=createHmac('sha256',key).update('lord-ai-relay/1\n').update(data).digest();
    const mac=Buffer.from(String(req.headers['x-lord-signature']||''),'hex');
    if(mac.length!==expected.length||!timingSafeEqual(mac,expected))deny();
    const d=JSON.parse(data),now=Date.now();
    for(const map of [probes,nonces,calls])for(const [k,entry] of map)if(entry.expires<now)map.delete(k);
    if(!Number.isSafeInteger(d.at)||Math.abs(now-d.at)>20000||!/^[a-f0-9-]{36}$/.test(d.nonce)||nonces.has(d.nonce)||!/^[a-f0-9]{64}$/.test(d.owner))deny();
    nonces.set(d.nonce,{expires:now+45000});
    // Only a signed, short-lived deployment probe may run without a real application task.
    if(d.action==='probe'){probes.set(d.owner,{expires:now+900000});return {ok:true}}
    const job=current(d.owner);
    if(!job){
      if(d.action==='select'&&probes.has(d.owner))return {probe:true};
      deny();
    }
    if(d.action==='select'){
      const e=product.entitlement(job.owner,now,false),policy=ai.select(e.code,'agent',job.owner);
      const call=randomUUID(),page=pageRequest(one('SELECT * FROM work WHERE id=?',job.job)?.title);
      const prior=one("SELECT state,expires FROM task_reviews WHERE owner=? AND job=? AND kind='tool' ORDER BY created DESC LIMIT 1",job.owner,job.job);
      const stopped=prior&&prior.state!=='approved';
      if(stopped)return {stopped:true,ar:page?.ar};
      calls.set(call,{expires:now+160000,job:job.job,owner:d.owner,policy,page});
      return {route:policy.route,limit:Math.min(e.outputTokens??4096,4096),call,...(page?{page:{...page,opened:!!prior}}:{})};
    }
    const state=calls.get(d.call);
    if(!state||state.owner!==d.owner||state.job!==job.job)deny();
    if(d.action==='result'&&!state.used){
      state.used=true;
      if(d.navigation){
        if(!state.page||d.detail!==JSON.stringify([{action:'open',url:state.page.url}],null,2)||
           one("SELECT 1 FROM task_reviews WHERE kind='tool' AND job=?",job.job))deny();
      }else{
        if(state.page&&d.detail)deny();
        ai.meter(job.job+'/'+d.call,job.owner,state.policy,d.usage);
      }
      if(!d.detail){calls.delete(d.call);return {allow:true}}
      if(typeof d.detail!=='string'||d.detail.length>3500)deny();
      const id=randomUUID();
      db.prepare("INSERT INTO task_reviews VALUES(?,?,?,'tool',?,'pending',?,?,NULL)").run(id,job.owner,job.job,d.detail,now+45000,now);
      state.ticket=id;return {ticket:id};
    }
    if(d.action==='decision'&&state.ticket&&state.ticket===d.ticket){
      const r=one("SELECT state,expires FROM task_reviews WHERE owner=? AND job=? AND id=? AND kind='tool'",job.owner,job.job,state.ticket);
      if(r?.state==='pending'&&r.expires>now)return {waiting:true};
      calls.delete(d.call);
      return r?.state==='approved'&&r.expires>now?{allow:true}:{allow:false,stopped:true};
    }
    deny();
  }
  return {serve,pending};
}
