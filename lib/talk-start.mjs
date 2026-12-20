// Keep a single private gateway startup across short HTTP requests. An
// account cannot open two leases while the first one is still starting.
export function talkStarts({wait=9000,grace=25000}={}){
  const pending=new Map();
  const busy=()=>{throw Object.assign(Error('talk_busy'),{status:409,code:'talk_busy'})};
  function forget(owner,entry){
    if(pending.get(owner)===entry)pending.delete(owner);
    clearTimeout(entry.timer);
  }
  function cancel(owner,key){
    const entry=pending.get(owner);
    if(!entry||entry.key!==key)return false;
    forget(owner,entry);
    entry.done.then(result=>{
      if(result.ready)return entry.close();
    }).catch(()=>{});
    return true;
  }
  async function poll(owner,key){
    const entry=pending.get(owner);
    if(!entry||entry.key!==key||entry.reading)busy();
    entry.reading=true;
    let alarm;
    try{
      const result=await Promise.race([entry.done,new Promise(resolve=>{
        alarm=setTimeout(()=>resolve({preparing:true}),wait);
      })]);
      if(pending.get(owner)!==entry)busy();
      if(!result.preparing)forget(owner,entry);
      if(result.error)throw result.error;
      return result;
    }finally{clearTimeout(alarm);entry.reading=false}
  }
  async function begin(owner,key,open,close){
    if(pending.has(owner))busy();
    const entry={key,close};
    pending.set(owner,entry);
    entry.done=Promise.resolve().then(open).catch(error=>({error})).then(result=>{
      // Close an unclaimed session when a device disappears during startup.
      if(pending.get(owner)===entry)entry.timer=setTimeout(()=>cancel(owner,key),grace).unref();
      return result;
    });
    return poll(owner,key);
  }
  return {begin,poll,cancel};
}
