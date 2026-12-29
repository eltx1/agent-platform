import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {workspace} from '../lib/lord-workspace.mjs';
import {memberSessions} from '../lib/member-sessions.mjs';
import {stageTimings,routeAudit,receiptSeparation} from '../lib/stage-timings.mjs';
import {research} from '../lib/work-research.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('a'),('b');CREATE TABLE sessions(token TEXT PRIMARY KEY,user TEXT,expires INTEGER);CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT,title TEXT,result TEXT,mode TEXT,created INTEGER);CREATE TABLE agent_jobs(id TEXT,owner TEXT,state TEXT);CREATE TABLE agent_options(job TEXT,format TEXT);CREATE TABLE ai_models(route TEXT);CREATE TABLE ai_ledger(owner TEXT,channel TEXT,route TEXT,work TEXT PRIMARY KEY,created INTEGER);");
  return db;
}
test('member renewals have absolute bounds, revocation is account-scoped and legacy sessions never extend',t=>{
  const db=fixture(t),s=memberSessions(db),day=86400000;
  assert.equal(s.start('a1','a','Android',false,0),90*86400);
  s.start('a2','a','iPhone',false,0);s.start('admin','b','',true,0);
  assert.equal(s.touch('admin','b',true,5*day),undefined);
  assert.equal(s.list('admin','b',5*day)[0].expires,7*day);
  assert.equal(s.others('a1','b',day).length,0);
  assert.deepEqual(s.others('a1','a',day),['a2']);
  assert.equal(s.touch('a2','a',false,17*day),undefined);
  assert.equal(s.touch('a1','a',false,70*day),90*86400);
  assert.equal(s.touch('a1','a',false,120*day),60*86400);
  assert.equal(s.touch('a1','a',false,180*day),undefined);
  assert.equal(s.list('a1','a',180*day).length,0);
  db.prepare("INSERT INTO sessions VALUES('old','a',?)").run(day*10);
  assert.equal(s.touch('old','a',false,day),undefined);
});
test('memory is opt-in and owner-scoped, preserves revision, permissions, deletion and contextual recall',t=>{
  const db=fixture(t);
  let enabled=true;
  const w=workspace(db,{canUse:()=>enabled});
  const draft={action:'save',kind:'memory',category:'decision',name:'Decision',body:'Revenue reporting is weekly'};
  const saved=w.action('a',draft);
  const read={kind:'memory',id:saved.id,action:'read'};
  assert.equal(w.memory('a','Revenue'),'');
  assert.throws(()=>w.action('b',read),/not_found/);
  const updated=w.action('a',{...draft,...saved,enabled:true});
  assert.ok(w.memory('a','Revenue').includes('weekly'));
  assert.equal(w.memory('a','coffee'),'');assert.equal(w.memory('b','Revenue'),'');
  assert.throws(()=>w.action('a',{...draft,...saved}),/stale/);
  enabled=false;
  assert.equal(w.memory('a','Revenue'),'');
  assert.throws(()=>w.action('a',draft),/forbidden/);
  w.action('a',{...read,action:'delete',revision:updated.revision});
  assert.throws(()=>w.action('a',read),/not_found/);
});
test('stage report pairs each attempt and signed receipt, separates unknown from overlapping aliases',async t=>{
  const db=fixture(t);
  db.exec('CREATE TABLE agent_events(job TEXT,seq INTEGER,created INTEGER,state TEXT);CREATE TABLE agent_activity(job TEXT,seq INTEGER,created INTEGER,kind TEXT);CREATE TABLE token_calls(id TEXT,owner TEXT,created INTEGER,channel TEXT,status TEXT)');
  const stage=stageTimings(db),now=Date.parse('2026-12-10');
  db.exec("INSERT INTO agent_events VALUES('j',1,"+now+",'queued'),('j',2,"+(now+10)+",'running'),('j',3,"+(now+130)+",'complete');INSERT INTO agent_activity VALUES('j',1,"+(now+60)+",'agent-request')");
  assert.equal(receiptSeparation(db,'a'),null);
  db.prepare("INSERT INTO token_calls VALUES('i','a',?,'agent','actual')").run(now+60);
  db.prepare("INSERT INTO ai_ledger VALUES('a','agent','worker','i',?),('a','chat','dialog','c',?)").run(now+120,now);
  assert.equal(receiptSeparation(db,'a'),true);
  const times=Object.fromEntries(stage.report('2026-12').map(r=>[r.stage,r.median]));
  assert.deepEqual(times,{'relay.agent':60,'agent.queue':10,'agent.start':50,'agent.attempt':120});
  db.exec('CREATE TABLE agent_phases(job TEXT,attempt INTEGER,sent INTEGER,returned INTEGER,reviewed INTEGER)');
  db.prepare("INSERT INTO agent_phases VALUES('j',?,?,?,?)").run(now+10,now+20,now+120,now+125);
  const phases=()=>Object.fromEntries(stage.report('2026-12').map(r=>[r.stage,r.median]));
  assert.deepEqual(phases(),{...times,'agent.dispatch':10,'agent.beforeModel':40,'agent.execution':60,'agent.inference':60,'agent.checks':5});
  db.prepare("UPDATE agent_phases SET returned=? WHERE job='j'").run(now+59);
  assert.equal(phases()['agent.beforeModel'],undefined);
  assert.equal(phases()['agent.execution'],undefined);
  await assert.rejects(stage.measure('python',async()=>{throw Error('no')}),/no/);
  assert.equal(db.prepare('SELECT ok FROM operation_times').get().ok,0);
  const rule=(channel,route)=>({plan:'Basic',channel,route,enabled:1,calls:1});
  const [r]=routeAudit({rules:[rule('chat','c'),rule('agent','a')],usage:[rule('agent','c'),rule('chat','c')]});
  assert.equal(r.configured,true);assert.equal(r.observed,false);
});
test('deep mode broadens the live queries, interleaves scholarly providers, preserves HTTPS and historical sorting',async()=>{
  const queries=[],hosts=[];
  const native=async q=>{queries.push(q);return [{title:q,text:'body',url:'https://host'+queries.length+'.org',date:'2025'}]};
  const transport=async url=>{
    const name=new URL(url).hostname;hosts.push(name);
    if(name==='api.datacite.org')return Response.json({data:[{attributes:{doi:'x',titles:[{title:'History'}],publicationYear:1992,publisher:'University'}}]});
    if(name==='www.ebi.ac.uk')return Response.json({resultList:{result:[{source:'MED',id:234,title:'Paper',abstractText:'Findings',pubYear:2015}]}});
    return Response.json({});
  };
  const r=await research({query:'water',deep:true,angles:['origins','evidence'],period:'archive'},native,{key:'',transport});
  assert.deepEqual(queries,['water','origins','evidence']);
  assert.equal(r.items[0].date,'1992');assert.ok(r.items.some(i=>i.url.startsWith('https://europepmc.org/')));
  assert.ok(hosts.includes('api.crossref.org'));
  await assert.rejects(research({query:'q',deep:true,angles:['a','b','c']},native),/invalid/);
});

import {evidence} from '../public/research-evidence.js';
test('research byte estimate matches UTF-8 delivery, with selected page numbers and immutable order',()=>{
  const items=[{title:'دراسة',text:'أرقام',url:'https://one.org/'},{title:'Data',text:'42',url:'https://example.org/'}];
  const paper={name:'private.pdf.txt',content:'\n[Page 4]\nأولاً\n[Page 5]\nالتالي'};
  const report=evidence(items,paper);
  assert.equal(report.bytes,Buffer.byteLength(report.content));
  assert.deepEqual(JSON.parse(report.content).map(r=>[r.index,r.page]),[[1,undefined],[2,undefined],[3,4],[4,5]]);
  assert.equal(report.items[2].url,'file:page/4');
  assert.equal(items.length,2);
  for(const content of ['no numbers','[Page 0]\ntext','[Page 2]\na\n[Page 2]\nb','[Page 1]\nb\n[Page 5]\nb',Array.from({length:9},(_,i)=>'[Page '+(i+1)+']\nx').join('\n')])
    assert.throws(()=>evidence(items,{...paper,content}));
  assert.ok(evidence(items,{...paper,content:'[Page 1]\n'+'و'.repeat(12000)}).bytes>24000);
});
test('research draft retains references while share is preview-bound, expires, and excludes file names',t=>{
  const db=fixture(t);let now=40000;
  db.exec("CREATE TABLE ai_providers(name TEXT);INSERT INTO work VALUES('r','a','Question','Answer [1]','agent',1),('x','a','Other','Unused','agent',1);INSERT INTO agent_jobs VALUES('r','a','complete'),('x','a','paused');INSERT INTO agent_options VALUES('r','txt')");
  const desk={present:x=>x},jobs={artifact:(owner,id)=>{assert.equal(owner,'a');assert.equal(id,'r');return {result:'Answer [1]\n[1] private.pdf · p. 4'}}};
  const ws=workspace(db,{canUse:()=>true,desk,jobs,now:()=>now});
  const item=ws.action('a',{action:'result',id:'r'});
  assert.match(item.draft,/private.pdf/);
  assert.equal(item.result,'Answer [1]');
  const save={action:'save',kind:'template',name:'Reusable',body:'Analyze this',category:'task',source:'r'};
  assert.throws(()=>ws.action('a',{...save,source:'x'}),/not_found/);
  assert.throws(()=>ws.action('b',save),/not_found/);
  const saved=ws.action('a',save);
  assert.equal(ws.action('a',{action:'read',kind:'template',id:saved.id}).body,'Analyze this');
  const link=ws.action('a',{action:'share',id:'r',confirm:true,preview:item.result,hours:1});
  assert.deepEqual({...ws.view(link.key)},{result:'Answer [1]',expires:now+3600000});
  now=link.expires;
  assert.throws(()=>ws.view(link.key),/not_found/);
});

test('draft history is private, bounded, revision-checked and keeps the sharing snapshot frozen',t=>{
  const db=fixture(t),api=workspace(db,{canUse:()=>true});
  const draft={kind:'draft',action:'save',category:'txt',body:'first',name:'notes'};
  let record=api.action('a',draft);
  const ask=(action,x={})=>api.action('a',{kind:'draft',action,id:record.id,...x});
  const link=ask('shareDraft',{preview:'first',revision:1,hours:1,confirm:true});
  record=ask('save',{name:'next',category:'docx',body:'second',revision:1});
  const versions=ask('versions');
  assert.equal(versions.revision,2);
  assert.equal(versions.items.length,1);
  assert.equal(versions.items[0].body,undefined);
  assert.equal(ask('version',{target:1}).body,'first');
  for(const action of ['versions','version','restore'])
    assert.throws(()=>api.action('b',{kind:'draft',action,id:record.id,target:1,revision:2}),/not_found/);
  assert.throws(()=>ask('restore',{target:1,revision:1}),/stale/);
  const copy=ask('restore',{target:1,revision:2});
  assert.equal(copy.revision,3);
  assert.equal(copy.body,'first');assert.equal(copy.category,'txt');
  assert.equal(ask('version',{target:2}).body,'second');
  assert.equal(api.view(link.key).result,'first');
  for(let i=3;i<32;i++)ask('save',{...draft,revision:i,body:'v'+i});
  assert.equal(ask('versions').items.length,25);
  assert.throws(()=>ask('version',{target:6}),/not_found/);
  ask('delete',{revision:32});
  assert.equal(db.prepare('SELECT count(*) n FROM draft_revisions').get().n,0);
  assert.throws(()=>api.view(link.key),/not_found/);
});

test('private reusable templates persist the selected output format without a file, action, or prior grant',t=>{
  const db=fixture(t),api=workspace(db,{canUse:()=>true,desk:{present:x=>x}});
  db.exec("CREATE TABLE ai_providers(name); INSERT INTO work VALUES('a1','a','Old task','Done','agent',1);INSERT INTO agent_jobs VALUES('a1','a','complete')");
  const data={kind:'template',action:'save',category:'task',name:'Sales',body:'Review {{month}}',source:'a1',format:'csv'};
  assert.throws(()=>api.action('a',{...data,format:'html'}),/invalid/);
  const {id}=api.action('a',{...data,file:'archive',review:'approved'});
  const read=()=>api.action('a',{action:'read',kind:'template',id});
  assert.equal(read().format,'csv');
  assert.equal(read().file,undefined);assert.equal(read().review,undefined);
  assert.equal(read().body,data.body);
  assert.throws(()=>api.action('a',{...data,format:'site',id,revision:0}),/stale/);
  assert.equal(read().format,'csv');
  api.action('a',{...data,id,format:'txt',revision:1});
  assert.equal(read().format,'txt');
});

test('local CSV skills retain only the matching columns from a completed owned comparison',t=>{
  const db=fixture(t),api=workspace(db,{canUse:()=>true,desk:{present:x=>x}});
  db.exec(`CREATE TABLE ai_providers(name);
    INSERT INTO work VALUES('local','a','Monthly check','Done','agent',1);
    INSERT INTO agent_jobs VALUES('local','a','complete');
    CREATE TABLE agent_references(job TEXT,summary TEXT,filenames TEXT);
    INSERT INTO agent_references VALUES('local','{"key":"SKU","amount":"Total","delta":"12"}','private.csv')`);
  const task={action:'result',id:'local',template:true};
  assert.throws(()=>api.action('b',task),/not_found/);
  const expected={key:'SKU',amount:'Total'};
  assert.deepEqual({...api.action('a',task).pair},expected);
  const {id}=api.action('a',{action:'save',kind:'template',category:'task',source:'local',name:'Check',body:'May'});
  db.exec("DELETE FROM agent_references");
  const result=api.action('a',{action:'read',kind:'template',id});
  assert.deepEqual({...result.pair},expected);
  assert.doesNotMatch(JSON.stringify(result),/private\.csv|delta/);
});

test('file-bound skills enforce current owner, revision, exact variable expansion and a fresh attachment',t=>{
  const db=fixture(t);
  let enabled=true;
  const ws=workspace(db,{canUse:()=>enabled,desk:{present:x=>x}});
  db.exec(`CREATE TABLE ai_providers(name TEXT);
    ALTER TABLE agent_options ADD COLUMN context TEXT;
    INSERT INTO work VALUES('batch','a','Export report','Success','agent',1);
    INSERT INTO agent_jobs VALUES('batch','a','complete');
    INSERT INTO agent_options VALUES('batch','csv','{"attachment":{"name":"jan.csv","content":"private values"}}')`);
  const task=ws.action('a',{action:'result',id:'batch',template:true});
  assert.equal(task.fileRequired,true);
  const payload={kind:'template',action:'save',source:'batch',category:'task',name:'Billing',body:'Export {{month}} for {{الناشر}}',format:'csv'};
  const base=ws.action('a',payload);
  const item=ws.action('a',{kind:'template',action:'read',id:base.id});
  assert.equal(item.fileRequired,true);
  assert.doesNotMatch(JSON.stringify(item),/jan\.csv|private values/);
  assert.throws(()=>ws.action('a',{...payload,fileRequired:'no'}),/invalid/);
  assert.throws(()=>ws.action('a',{...payload,body:'password=temporary'}),/unsafe_memory/);
  const ref={...base,values:['July','شركة']},run={channel:'agent',title:'Export July for شركة',format:'csv',hasFile:true};
  assert.doesNotThrow(()=>ws.checkTemplate('a',ref,run));
  assert.throws(()=>ws.checkTemplate('a',ref,{...run,hasFile:false}),/file_required/);
  assert.throws(()=>ws.checkTemplate('b',ref,run),/not_found/);
  assert.throws(()=>ws.checkTemplate('a',ref,{...run,format:'site'}),/stale/);
  assert.throws(()=>ws.checkTemplate('a',ref,{...run,channel:'guide'}),/stale/);
  assert.throws(()=>ws.checkTemplate('a',ref,{...run,title:'Unrelated request'}),/stale/);
  assert.throws(()=>ws.checkTemplate('a',{...ref,values:['July']},run),/invalid/);
  assert.throws(()=>ws.checkTemplate('a',{...ref,values:['July',' ']},run),/invalid/);
  enabled=false;
  assert.throws(()=>ws.checkTemplate('a',ref,run),/forbidden/);
  enabled=true;
  const edit=ws.action('a',{...payload,...base,fileRequired:false});
  assert.throws(()=>ws.checkTemplate('a',ref,run),/stale/);
  assert.doesNotThrow(()=>ws.checkTemplate('a',{...ref,revision:edit.revision},{...run,hasFile:false}));
  db.prepare("UPDATE agent_options SET context=?").run(JSON.stringify({attachment:{name:'project-memory.txt',content:'private project notes'}}));
  const copy=ws.action('a',payload);
  assert.equal(ws.action('a',{action:'read',kind:'template',id:copy.id}).fileRequired,false);
});

test('saved local comparison bindings cannot silently switch columns or use an agent route',t=>{
  const db=fixture(t),ws=workspace(db,{canUse:()=>true,desk:{present:x=>x}});
  db.exec(`CREATE TABLE ai_providers(name);
    INSERT INTO work VALUES('t','a','Compare','Done','agent',1);
    INSERT INTO agent_jobs VALUES('t','a','complete');
    CREATE TABLE agent_references(job TEXT,summary TEXT);
    INSERT INTO agent_references VALUES('t','{"key":"Publisher","amount":"Net"}')`);
  const saved=ws.action('a',{kind:'template',action:'save',category:'task',source:'t',name:'Monthly',body:'Compare'});
  const ref={...saved,values:[]},run={channel:'pair',title:'Compare',key:'Publisher',amount:'Net'};
  assert.doesNotThrow(()=>ws.checkTemplate('a',ref,run));
  assert.throws(()=>ws.checkTemplate('a',ref,{...run,amount:'Gross'}),/stale/);
  assert.throws(()=>ws.checkTemplate('a',ref,{...run,channel:'agent'}),/stale/);
});

import {revisionSpan} from '../public/studio-preview.js';
test('unchanged downloads retain draft history and comparison isolates the edited range',t=>{
  const db=fixture(t),ws=workspace(db,{canUse:()=>true});
  const input={kind:'draft',action:'save',category:'txt',name:'Notes',body:'First\nSecond'};
  const saved=ws.action('a',input);
  assert.equal(ws.action('a',{...input,...saved}).revision,1);
  assert.equal(db.prepare('SELECT count(*) n FROM draft_revisions').get().n,0);
  assert.throws(()=>ws.action('a',{...input,...saved,revision:0}),/stale/);
  assert.equal(revisionSpan('أ\r\nب','أ\nب'),null);
  assert.deepEqual(revisionSpan('أ\nب\nج','أ\nج'),{line:2,earlier:['ب'],current:[]});
  assert.deepEqual(revisionSpan('a','a\n<x>'),{line:2,earlier:[],current:['<x>']});
  const huge='x\n'.repeat(30000);
  assert.deepEqual(revisionSpan(huge+'a',huge+'b'),{line:30001,earlier:['a'],current:['b']});
});
