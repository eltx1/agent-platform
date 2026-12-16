import {createHash,randomUUID} from 'node:crypto';
export const keyOf=id=>{
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))throw Error('Invalid workspace');
  return createHash('sha256').update('lord-runtime-v1:'+id).digest('hex');
};
function busy(){throw Object.assign(Error('Workspace unavailable'),{status:409})}

// Only one broker may own each runtime store. Locks cover startup, shutdown,
// mode changes and the full inference call. A busy request is never queued
// across a privacy boundary.
export function pool(driver,{max=1,idle=300000,now=Date.now}={}){
  if(!Number.isSafeInteger(max)||max<1||!Number.isSafeInteger(idle)||idle<1000)throw Error('Bad limits');
  const entries=new Map(),locks=new Set();
  const lock=async (key,fn)=>{
    if(locks.has(key))busy();
    locks.add(key);
    try{return await fn()}finally{locks.delete(key)}
  };
  async function stop(key){
    const entry=entries.get(key);
    if(!entry)return;
    entry.live=false;
    entry.viewer?.close();
    await driver.stop(key);
    entries.delete(key);
  }
  async function launch(key,mode){
    const current=entries.get(key);
    if(current?.mode===mode&&current.live){
      current.touched=now();return current;
    }
    await stop(key);
    if(entries.size>=max){
      const available=[...entries].filter(([other,e])=>!locks.has(other)&&e.mode==='agent')
        .sort((a,b)=>a[1].touched-b[1].touched);
      if(!available.length)busy();
      const other=available[0][0];
      await lock(other,()=>stop(other));
      if(entries.size>=max)busy();
    }
    const entry={mode,touched:now(),live:false};
    entries.set(key,entry);
    try{
      entry.target=await driver.start(key,mode);
      entry.live=true;
      entry.started=entry.touched=now();
      return entry;
    }catch(e){await stop(key);throw e}
  }
  return {
    run(id,fn){
      const k=keyOf(id);
      return lock(k,async()=>{
        if(driver.paused(k))busy();
        const entry=await launch(k,'agent');
        try{return await fn(entry.target)}
        catch(e){await stop(k);throw e}
        finally{entry.touched=now()}
      });
    },
    status(id){
      const k=keyOf(id),e=entries.get(k);
      return {paused:driver.paused(k),mode:locks.has(k)?'busy':e?.live?e.mode:'off'};
    },
    control(id,action,session){
      const k=keyOf(id);
      return lock(k,async()=>{
        if(action==='private'){
          if(!session)busy();
          driver.pause(k,true);
          await stop(k);
          const e=await launch(k,'private');
          e.session=session;
          e.ticket=randomUUID();
          return {ticket:e.ticket,paused:true,mode:'private'};
        }
        if(!['stop','resume','erase'].includes(action))throw Error('Invalid action');
        if(action==='erase')driver.pause(k,true);
        await stop(k);
        if(action==='erase')await driver.erase(k);
        if(action==='resume')driver.pause(k,false);
        return {paused:driver.paused(k),mode:'off'};
      });
    },
    connect(id,session,ticket,open){
      const k=keyOf(id),e=entries.get(k);
      if(locks.has(k)||!e?.live||e.mode!=='private'||!ticket||
        now()-e.touched>45000||ticket!==e.ticket||session!==e.session||!driver.paused(k))busy();
      e.ticket=null;
      e.viewer=open(e.target,()=>{e.touched=now()});
    },
    async sweep(){
      for(const [k,e] of entries){
        if(!locks.has(k)&&(now()-e.touched>=idle||(e.mode==='private'&&now()-e.started>=900000)))await lock(k,()=>stop(k));
      }
    },
    async drain(){
      for(const k of entries.keys())await lock(k,()=>stop(k));
    }
  };
}
