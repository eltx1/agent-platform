import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
const deny=()=>{throw Object.assign(Error('forbidden'),{status:403,code:'forbidden'})};
const keyOf=id=>createHash('sha256').update('lord-runtime-v1:'+id).digest('hex');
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
      const call=randomUUID();
      calls.set(call,{expires:now+110000,job:job.job,owner:d.owner,policy});
      return {route:policy.route,limit:Math.min(e.outputTokens??4096,4096),call};
    }
    const state=calls.get(d.call);
    if(!state||state.owner!==d.owner||state.job!==job.job)deny();
    if(d.action==='result'&&!state.used){
      state.used=true;
      ai.meter(job.job+'/'+d.call,job.owner,state.policy,d.usage);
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
      return {allow:r?.state==='approved'&&r.expires>now};
    }
    deny();
  }
  return {serve,pending};
}
