// Stored per plan. Explicit bounds are protocol / resource constraints, never
// a list of currently available subscriptions or providers.
const reject=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const limits=[8192,16384,32768,65536];
export const runtimeFields={
  parallel:[1,16,1],contextBytes:[1024,24000,24000],reply:[128,32768,4096],
  attachmentReply:[128,32768,4096],maxTeam:[1,4,4],
  lead:[8192,65536,16384,limits],specialist:[8192,65536,8192,limits],
  reserve:[0,1000000,16384],history:[0,12,4],watchLimit:[0,25,3],
  resumes:[0,20,3],partCeiling:[8192,65536,65536,limits],
  workspaces:[0,100,5],teamSeats:[1,100,10],teamStorageKB:[16,1048576,10240],schedules:[0,200,25]
};
const defaults=Object.fromEntries(Object.entries(runtimeFields).map(([k,v])=>[k,v[2]]));
const has=(db,name)=>!!db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
export function installRuntime(db,env=process.env){
  db.exec(`CREATE TABLE IF NOT EXISTS runtime_policy(
    plan TEXT PRIMARY KEY REFERENCES plans(code) ON DELETE CASCADE,
    revision INTEGER NOT NULL,settings TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runtime_changes(
      plan TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL,
      stamp INTEGER NOT NULL,settings TEXT NOT NULL, PRIMARY KEY(plan,revision));`);
  const insert=db.prepare('INSERT OR IGNORE INTO runtime_policy VALUES(?,0,?)');
  // One-time import only. Subsequent changes, including renamed plans, are
  // read from the same row in the worker and the web process.
  for(const {code} of db.prepare('SELECT code FROM plans WHERE code NOT IN (SELECT plan FROM runtime_policy)').all()){
    const inherited=Number(env['CHAT_'+code.toUpperCase()+'_OUTPUT_TOKENS']);
    const attachmentReply=Number.isSafeInteger(inherited)&&inherited>=768&&inherited<=32768?inherited:
      code==='Starter'?defaults.attachmentReply:32768;
    const parallel=new Map([['Plus',2],['Studio',3],['Business',4]]).get(code)??1;
    insert.run(code,JSON.stringify({...defaults,parallel,attachmentReply,reply:Math.min(4096,attachmentReply)}));
  }
}
export function runtimeFor(db,plan){
  const row=has(db,'runtime_policy')&&db.prepare('SELECT revision,settings FROM runtime_policy WHERE plan=?').get(plan);
  return {plan,revision:row?.revision??0,...defaults,...(row?JSON.parse(row.settings):{})};
}
export function runtimePlans(db){
  return db.prepare('SELECT code FROM plans ORDER BY rowid').all().map(({code})=>runtimeFor(db,code));
}
export function runtimeAdmin(db,actor,d){
  if(d?.action==='list')return {fields:runtimeFields,plans:runtimePlans(db)};
  if(d?.action!=='update'||typeof d.plan!=='string'||!Number.isSafeInteger(d.revision)||
     !d.settings||typeof d.settings!=='object'||Object.keys(d.settings).length!==Object.keys(runtimeFields).length)reject();
  const next={};
  for(const [key,[lo,hi,,choices]] of Object.entries(runtimeFields)){
    const v=d.settings[key];
    if(!Number.isSafeInteger(v)||v<lo||v>hi||choices&&!choices.includes(v))reject();
    next[key]=v;
  }
  if(Math.max(next.lead,next.specialist)>next.partCeiling)reject();
  const raw=JSON.stringify(next);
  db.exec('BEGIN IMMEDIATE');
  try{
    if(!has(db,'runtime_policy')||!db.prepare('SELECT 1 FROM plans WHERE code=?').get(d.plan))reject();
    installRuntime(db);
    if(!db.prepare('UPDATE runtime_policy SET revision=revision+1,settings=? WHERE plan=? AND revision=?')
      .run(raw,d.plan,d.revision).changes)reject(409,'stale');
    const at=Date.now();
    db.prepare('INSERT INTO runtime_changes VALUES(?,?,?,?,?)').run(d.plan,d.revision+1,actor,at,raw);
    db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)').run(actor,'runtime-policy',d.plan,at);
    db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
  return {fields:runtimeFields,plans:runtimePlans(db)};
}
