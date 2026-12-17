// One sampler in the web service. Only fixed signal names, counters and times
// reach the incident log. Request, tenant, task and provider data stay out.
const period=15_000;
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
const limits={memoryMiB:[128,1048576],waitSeconds:[30,86400],errorLimit:[1,10000]};
const integer=(n,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const critical=new Set(['isolation','worker','broker','telemetry','errors']);

export function monitor(db,{admin,status,live=false,operatorId=process.env.PLATFORM_ADMIN_ID,
  autoStart=true,now=Date.now,log=message=>console.warn(message)}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS monitor_policy(
      id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,
      memoryMiB INTEGER NOT NULL,waitSeconds INTEGER NOT NULL,errorLimit INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO monitor_policy VALUES(1,0,1536,300,5);
    CREATE TABLE IF NOT EXISTS monitor_incidents(
      id INTEGER PRIMARY KEY AUTOINCREMENT,signal TEXT NOT NULL,level TEXT NOT NULL,
      opened INTEGER NOT NULL,observed INTEGER NOT NULL,value INTEGER NOT NULL,
      ack INTEGER,closed INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS monitor_open ON monitor_incidents(signal) WHERE closed IS NULL;
  `);
  const policy=db.prepare('SELECT version,memoryMiB,waitSeconds,errorLimit FROM monitor_policy WHERE id=1');
  // A user typing a password can leave a task waiting intentionally.
  const oldest=db.prepare(`SELECT min(j.created) AS first FROM agent_jobs j
    WHERE j.state='queued' AND NOT EXISTS(
      SELECT 1 FROM agent_wait w WHERE w.job=j.id AND w.reason='privacy-wait')`);
  const uncertain=db.prepare("SELECT count(*) AS n FROM agent_jobs WHERE state='uncertain' AND updated>?");
  const opened=db.prepare('SELECT id,signal,level,opened,observed,value,ack,closed FROM monitor_incidents WHERE closed IS NULL ORDER BY level,id DESC');
  const history=db.prepare('SELECT id,signal,level,opened,observed,value,ack,closed FROM monitor_incidents WHERE closed IS NOT NULL ORDER BY closed DESC,id DESC LIMIT 30');
  const add=db.prepare('INSERT INTO monitor_incidents(signal,level,opened,observed,value) VALUES(?,?,?,?,?)');
  const update=db.prepare('UPDATE monitor_incidents SET observed=?,value=? WHERE id=? AND closed IS NULL');
  const close=db.prepare('UPDATE monitor_incidents SET closed=? WHERE id=? AND closed IS NULL');
  const trim=db.prepare(`DELETE FROM monitor_incidents WHERE id IN(
    SELECT id FROM monitor_incidents WHERE closed IS NOT NULL ORDER BY closed DESC,id DESC LIMIT -1 OFFSET 100)`);
  function transaction(run){
    db.exec('BEGIN IMMEDIATE');
    try{const result=run();db.exec('COMMIT');return result}
    catch(error){db.exec('ROLLBACK');throw error}
  }
  const check=user=>{if(!admin(user))fail(403,'forbidden')};
  let checked=null,stopped=false,timer,busy=false,storageError=false;
  // Bound memory even when every request fails. No raw exception or URL is accepted.
  const buckets=Array.from({length:60},()=>({second:-1,count:0}));
  function failure(){
    const second=Math.floor(now()/1000),bucket=buckets[second%60];
    if(bucket.second!==second){bucket.second=second;bucket.count=0}
    bucket.count=Math.min(1_000_000,bucket.count+1);
  }
  function errorCount(time){
    const second=Math.floor(time/1000);
    return buckets.reduce((n,b)=>n+(second>=b.second&&second-b.second<60?b.count:0),0);
  }
  function read(user){
    check(user);
    const items=opened.all(),time=now();
    return {now:time,checked,live,stale:storageError||checked==null||time<checked||time-checked>period*3,
      open:items.length,critical:items.filter(x=>x.level==='critical').length,
      unread:items.filter(x=>x.ack==null).length,errors:errorCount(time),
      policy:policy.get(),items,history:history.all()};
  }
  function write(user,data){
    check(user);
    if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'invalid');
    const exact=keys=>Object.keys(data).length===keys.length&&keys.every(k=>Object.hasOwn(data,k));
    transaction(()=>{
      const time=now();
      let action,target;
      if(data.action==='ack'&&exact(['action','id'])&&integer(data.id,1)){
        const incident=db.prepare('UPDATE monitor_incidents SET ack=? WHERE id=? AND closed IS NULL AND ack IS NULL RETURNING signal').get(time,data.id);
        if(!incident)fail(409,'stale_alert');
        action='alert-ack';target=incident.signal+' #'+data.id;
      }else if(data.action==='settings'&&exact(['action','version',...Object.keys(limits)])&&integer(data.version)&&
        Object.entries(limits).every(([field,range])=>integer(data[field],...range))){
        const saved=db.prepare('UPDATE monitor_policy SET version=version+1,memoryMiB=?,waitSeconds=?,errorLimit=? WHERE id=1 AND version=?')
          .run(data.memoryMiB,data.waitSeconds,data.errorLimit,data.version);
        if(!saved.changes)fail(409,'stale_alert');
        action='alert-settings';target=JSON.stringify(policy.get());
      }else fail(400,'invalid');
      db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)').run(user.id,action,target,time);
    });
    return read(user);
  }

  const strikes=new Map();
  function collect(snapshot,time){
    const p=policy.get(),signals=new Map();
    // Null means known healthy. Omit unknown samples completely so a failed
    // probe cannot announce recovery for an unrelated, still open incident.
    function inspect(signal,bad,value=1,count=1){
      const consecutive=bad?Math.min(count,(strikes.get(signal)??0)+1):0;
      strikes.set(signal,consecutive);
      if(!bad)signals.set(signal,null);
      else if(consecutive===count)signals.set(signal,value);
    }
    const errors=errorCount(time);
    inspect('errors',errors>=p.errorLimit,errors);
    const recent=uncertain.get(time-3600000).n;
    inspect('uncertain',recent>0,recent);
    if(!live)return signals;
    const known=snapshot&&integer(snapshot.accounts)&&integer(snapshot.enrolled)&&
      typeof snapshot.automatic==='boolean'&&typeof snapshot.policy?.paused==='boolean';
    inspect('telemetry',!known);
    if(!known)return signals;
    const {worker,runtime,accounts,enrolled,automatic}=snapshot;
    inspect('isolation',!automatic||accounts!==enrolled,Math.max(0,accounts-enrolled));
    inspect('worker',!worker?.online,1,2);
    const first=oldest.get().first;
    const age=first===null?0:Math.max(0,Math.floor((time-first)/1000));
    inspect('queue',!snapshot.policy.paused&&age>=p.waitSeconds,age);
    const available=integer(runtime?.availableMiB);
    inspect('broker',!available,1,2);
    if(available){
      inspect('memory',runtime.availableMiB<p.memoryMiB,runtime.availableMiB,2);
      inspect('cpu',runtime.cpuPressure===true,1,2);
    }
    return signals;
  }
  function record(signals,time){
    const existing=new Map(opened.all().map(item=>[item.signal,item]));
    const transitions=[];
    if(!existing.size&&![...signals.values()].some(value=>value!==null))return;
    transaction(()=>{
      for(const [name,value] of signals){
        const item=existing.get(name);
        if(value===null){
          if(!item)continue;
          close.run(time,item.id);
          transitions.push('recovered '+name);
        }else if(item){
          update.run(time,value,item.id);
        }else{
          add.run(name,critical.has(name)?'critical':'warning',time,time,value);
          transitions.push('opened '+name);
        }
      }
      if(transitions.length)trim.run();
    });
    for(const text of transitions)log('Monitor '+text);
  }
  async function sample(){
    if(busy||stopped)return;
    busy=true;
    try{
      let snapshot;
      if(live){
        try{snapshot=await status({id:operatorId})}catch{/* handled as a lost signal */}
      }
      if(stopped)return;
      const time=now();
      record(collect(snapshot,time),time);
      checked=time;
      storageError=false;
    }catch{
      if(!storageError)log('Monitor sample unavailable');
      storageError=true;
    }finally{busy=false}
  }
  if(autoStart&&operatorId){
    void sample();
    timer=setInterval(sample,period);
    timer.unref();
  }
  return {read,write,sample,failure,stop(){stopped=true;clearInterval(timer)}};
}
