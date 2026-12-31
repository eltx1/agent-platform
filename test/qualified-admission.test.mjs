import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {stage} from '../lib/operator-pools.mjs';
import {applyComboChange,finishLab,init,labDefaults,labLimits,labReport,reserveLab,syncLab} from '../lib/model-evals.mjs';

const digest=s=>createHash('sha256').update(s.toLowerCase()).digest('hex');
const step=(model,id)=>({kind:'model',model,id:randomUUID(),connectionId:id,allowedConnectionIds:[id],weight:7});
function fixture(t,{patch={},score=()=>1,priced=false,admission=true}={}){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`PRAGMA trusted_schema=OFF; PRAGMA recursive_triggers=ON;
    CREATE TABLE combos(id TEXT PRIMARY KEY,name TEXT UNIQUE,data TEXT,sort_order,created_at,updated_at,context_cache_protection);
    CREATE TABLE provider_connections(id TEXT PRIMARY KEY,provider TEXT,api_key TEXT,is_active INTEGER);
    CREATE TABLE provider_nodes(id TEXT PRIMARY KEY,prefix TEXT,base_url TEXT);
    CREATE TABLE key_value(namespace,key,value);
    CREATE TABLE quota_snapshots(connection_id,window_key,remaining_percentage,is_exhausted,next_reset_at,created_at);
    INSERT INTO provider_connections VALUES('active-account','pool','fixture',1),('private-pin','provider','fixture',1);
    INSERT INTO provider_nodes VALUES('provider','alias','https://fixture.invalid');
    INSERT INTO key_value VALUES('feature_flags','OMNIROUTE_EMERGENCY_FALLBACK','false');`);
  const candidate={...step('alias/publisher/next-2','private-pin'),providerId:'provider',label:'local-only',...patch};
  const put=(name,models)=>db.prepare('INSERT INTO combos VALUES(?,?,?,1,0,0,1)').run(name,name,JSON.stringify({name,strategy:'auto',models}));
  const read=name=>JSON.parse(db.prepare('SELECT data FROM combos WHERE name=?').get(name).data);
  const snapshot=()=>db.prepare('SELECT * FROM combos ORDER BY id').all();
  put('chat',[step('pool/dialog','active-account')]);
  put('agent',[step('pool/tools','active-account')]);
  stage(db);
  put('lord-lab',[candidate,step('pool/other','active-account')]);
  init(db);
  const target=labReport(db).candidates.find(r=>r.model===candidate.model).target;
  const row=()=>labReport(db).candidates.find(r=>r.target===target);
  const signed=flag=>syncLab(db,[],Date.now(),true,new Set(),labDefaults,[{target,until:Date.now()+120000,admission:flag}]);
  const command=(action='admitChat')=>({id:randomUUID(),target,action,token:labReport(db).token,until:Date.now()+90000});
  const apply=(cmd,blocked=new Set())=>applyComboChange(db,cmd,Date.now(),blocked);
  signed(admission);
  const checks=Object.keys(labLimits).length*labDefaults.rounds;
  for(let i=0;i<checks;i++){
    const job=reserveLab(db);
    assert.equal(job?.target,target);
    const result={kind:job.kind,round:job.round,score:score(job.kind),ms:15,calls:1,input:100,output:40,
      metered:1,priced:priced?1:0,nanoUSD:priced?9:0};
    assert.equal(finishLab(db,job,result),true);
  }
  return {db,row,target,candidate,read,command,apply,snapshot,signed};
}

test('a signed qualified step moves once from staging, then extends to the other pool with the same pin and metadata',t=>{
  const {db,row,candidate,read,command,apply,snapshot}=fixture(t);
  const chat=read('chat'),agent=read('agent'),other=read('lord-lab').models[1];
  const first=command('admitAgent');
  assert.deepEqual(row().admit,['chat','agent']);
  assert.doesNotMatch(JSON.stringify(row()),/private-pin|local-only/);
  assert.equal(apply(first),'changed');
  const committed=snapshot();
  assert.equal(apply(first),'changed');
  assert.deepEqual(snapshot(),committed);
  assert.deepEqual(read('chat'),chat);
  assert.deepEqual(read('lord-lab').models,[other]);
  const added=read('agent').models.at(-1);
  assert.deepEqual(read('agent').models.slice(0,-1),agent.models);
  assert.notEqual(added.id,candidate.id);
  assert.deepEqual({...added,id:candidate.id},candidate);
  assert.deepEqual(row().admit,['chat']);
  assert.equal(apply(command('admitAgent')),'rejected');
  assert.equal(apply(command()),'changed');
  assert.deepEqual(row().admit,[]);
  assert.deepEqual({...read('chat').models.at(-1),id:candidate.id},candidate);
  assert.notEqual(read('chat').models.at(-1).id,added.id);
  assert.equal(apply(command('suspend')),'changed');
  assert.deepEqual(read('agent').models,agent.models);
  assert.equal(apply(first),'changed');
  assert.equal(read('agent').models.length,1);
  assert.equal(apply(command('restore')),'changed');
  assert.equal(read('agent').models.length,2);
  assert.equal(labReport(db).guard,true);
});

test('channel decisions use the current grade independently and require the latest complete suite',t=>{
  const chat=fixture(t,{score:k=>k==='tools'?0:1});
  assert.deepEqual(chat.row().admit,['chat']);
  assert.equal(chat.apply(chat.command('admitAgent')),'rejected');
  const agent=fixture(t,{score:k=>k==='arabic'?0:1});
  assert.deepEqual(agent.row().admit,['agent']);
  assert.equal(agent.apply(agent.command()),'rejected');
  const incomplete=fixture(t,{score:k=>k==='tools'?null:1});
  assert.deepEqual(incomplete.row().admit,[]);
  const charged=fixture(t,{priced:true});
  assert.deepEqual(charged.row().admit,[]);
});

test('a probe-only permit, missing protection inventory, protected route or expired authority cannot add a model',t=>{
  const {db,command,apply,signed,snapshot,candidate}=fixture(t,{admission:false});
  const before=snapshot();
  assert.equal(apply(command()),'rejected');
  signed(true);
  assert.equal(applyComboChange(db,command()),'rejected');
  for(const protectedName of ['chat',candidate.model,'provider/publisher/next-2','lord-ir-simple']){
    assert.equal(apply(command(),new Set([digest(protectedName)])),'rejected');
  }
  db.exec('UPDATE temp.lord_admit_ok SET until=0');
  assert.equal(apply(command()),'rejected');
  signed(true);
  db.exec('DELETE FROM lord_eval_ok');
  assert.equal(apply(command()),'rejected');
  assert.deepEqual(snapshot(),before);
  signed(true);
  assert.equal(apply(command()),'changed');
});

test('only one explicitly approved account is eligible, including a singleton allowlist',t=>{
  const automatic=fixture(t,{patch:{connectionId:null,allowedConnectionIds:[]}});
  assert.deepEqual(automatic.row().admit,[]);
  const wider=fixture(t,{patch:{allowedConnectionIds:['private-pin','other-account']}});
  assert.deepEqual(wider.row().admit,[]);
  const singleton=fixture(t,{patch:{connectionId:null}});
  assert.deepEqual(singleton.row().admit,['chat','agent']);
  assert.equal(singleton.apply(singleton.command()),'changed');
  assert.deepEqual(singleton.read('chat').models.at(-1).allowedConnectionIds,['private-pin']);
});

for(const [reason,sql] of [
  ['disabled admission guard','UPDATE lord_lab_policy SET armed=0'],
  ['expired grant','UPDATE lord_lab_grant SET until=0'],
  ['different signature',"UPDATE lord_lab_grant SET signature='[]'"],
  ['failed axis','UPDATE lord_lab_grant SET chat=0'],
  ['policy changed','UPDATE lord_eval_profile SET data=json_set(data,\'$.rounds\',3)'],
  ['wrong suite','UPDATE lord_lab SET suite=suite+1'],
  ['superseded qualification',"INSERT INTO lord_lab(id,target,suite,rounds,started,updated,state) SELECT 'new',target,suite,rounds,updated+1,updated+1,'stopped' FROM lord_lab"],
  ['release-only run',"INSERT INTO lord_route_order SELECT 1,'present','partial',NULL,target,started,id FROM lord_lab"],
  ['incident','INSERT INTO lord_lab_incident SELECT target,updated FROM lord_lab'],
  ['paid router tariff',`INSERT INTO key_value VALUES('pricing','alias','{"publisher/next-2":{"input":2,"output":4,"cached":1}}')`],
  ['emergency fallback',"UPDATE key_value SET value='true'"],
  ['global fallback',`INSERT INTO key_value VALUES('settings','globalFallbackModel','"other/model"')`],
  ['exhaustion',"INSERT INTO quota_snapshots VALUES('private-pin','daily',0,1,datetime('now','+1 hour'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))"],
  ['inactive connection',"UPDATE provider_connections SET is_active=0 WHERE id='private-pin'"],
  ['credential replacement',"UPDATE provider_connections SET api_key='replacement' WHERE id='private-pin'"],
  ['destination account excluded',`UPDATE combos SET data=json_set(data,'$.autoConfig.accountPreferences',json('{"private-pin":"excluded"}')) WHERE name='lord-ir-simple'`],
  ['same model already present',`UPDATE combos SET data=json_insert(data,'$.models[#]',json((SELECT data->'$.models[0]' FROM combos WHERE name='lord-lab'))) WHERE name='chat'`],
  ['held model',`INSERT INTO lord_paused_member SELECT 'other',json_array(json_object('name','chat','step',json_extract(data,'$.models[0]'))),0 FROM combos WHERE name='lord-lab'`],
  ['held canonical route',`INSERT INTO lord_paused_member SELECT 'other',json_array(json_object('name','chat','step',json_set(data->'$.models[0]','$.model','provider/publisher/next-2'))),0 FROM combos WHERE name='lord-lab'`],
  ['duplicate under canonical prefix',`UPDATE combos SET data=json_set(data,'$.models[1].model','provider/publisher/next-2') WHERE name='lord-lab'`],
  ['staging metadata changed',`UPDATE combos SET data=json_set(data,'$.models[0].weight',100) WHERE name='lord-lab'`]
])test('revalidates under lock and refuses '+reason,t=>{
  const {db,command,apply,snapshot}=fixture(t),change=command();
  db.exec(sql);
  if(['same model already present','held model','held canonical route','duplicate under canonical prefix'].includes(reason))
    change.token=labReport(db).token;
  const before=snapshot();
  assert.equal(apply(change),'rejected');
  assert.deepEqual(snapshot(),before);
});

test('projection failure restores staging and source atomically, and a rejected receipt cannot later succeed by replay',t=>{
  const {db,read,command,apply,snapshot}=fixture(t);
  const before=snapshot(),change=command();
  db.exec("CREATE TRIGGER break_projection BEFORE UPDATE ON combos WHEN NEW.name='lord-ir-review' BEGIN SELECT RAISE(ABORT,'fixture'); END");
  assert.equal(apply(change),'rejected');
  assert.deepEqual(snapshot(),before);
  db.exec('DROP TRIGGER break_projection');
  assert.equal(apply(change),'rejected');
  assert.deepEqual(snapshot(),before);
  assert.equal(apply(command()),'changed');
  assert.equal(read('chat').models.length,2);
});
