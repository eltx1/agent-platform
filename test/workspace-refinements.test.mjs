import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {taskCenter} from '../lib/task-center.mjs';
import {teamProgress} from '../public/task-space.js';
import {appendOpenWork} from '../public/studio.js';
import {replaceInDraft} from '../public/studio-preview.js';
import {evidence,evidenceProfile,passageSelection} from '../public/research-evidence.js';
import {catalog,appMatches} from '../public/lord-apps.js';
import {duplicateStyle} from '../public/custom-agents.js';
import {metrics,salesScenarios,draftSubtitles} from '../public/app-lab.js';

test('attention queue keeps the latest unexpired approval first across pages, searches and owners',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,created);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,updated);
    CREATE TABLE task_reviews(id TEXT PRIMARY KEY,job,owner,kind,created,expires,state);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<42)
      INSERT INTO work SELECT 'job'||i,'a','agent','Report '||i,i FROM n;
    INSERT INTO agent_jobs SELECT id,user,'failed',created+50 FROM work;
    INSERT INTO work VALUES('other','b','agent','Other',300),('done','a','agent','Finished',300);
    INSERT INTO agent_jobs VALUES('other','b','paused',301),('done','a','complete',301);
    UPDATE agent_jobs SET state='uncertain' WHERE id='job4';
    UPDATE agent_jobs SET state='running' WHERE id='job1';
    INSERT INTO task_reviews VALUES('id1','job1','a','tool',1,400,'pending'),
      ('id2','job1','a','tool',3,410,'pending'),('id3','job5','a','tool',4,90,'pending');`);
  let now=310;
  const list=taskCenter(db,()=>now);
  const page=list('a',{view:'attention'});
  assert.equal(page.items[0].id,'job1');
  assert.equal(page.items[0].notice,'review.id2');
  assert.equal(page.items.length,20);
  assert.equal(list('a',{view:'attention',term:'Report 4'}).items[0].id,'job42');
  assert.equal(list('a',{view:'attention',term:'Other'}).items.length,0);
  assert.equal(list('a',{view:'attention',before:'other'}).items.length,0);
  assert.equal(list('a',{view:'failed'}).items.some(x=>x.state!=='failed'),false);
  const ids=[];
  let before=null;
  do{
    const batch=list('a',{view:'attention',before});before=batch.next;
    ids.push(...batch.items.map(x=>x.id));
  }while(before);
  assert.equal(ids.length,42);
  assert.equal(new Set(ids).size,42);
  const alerts=list('a',{view:'unread'});
  const {id,notice}=alerts.items.at(-1);
  assert.ok(list('a',{view:'seen',id,notice}).read);
  assert.ok(list('a',{view:'unread',before:alerts.next}).items.length);
  db.prepare('DELETE FROM task_notice_reads WHERE job=?').run(id);
  assert.equal(list('a',{view:'badge'}).interventions,42);
  assert.equal(list('a',{view:'badge'}).unread,43);
  assert.equal(list('b',{view:'badge'}).interventions,1);
  assert.equal(list('a',{view:'seen',id:'job1',notice:'review.id2'}).read,true);
  assert.equal(list('a',{view:'badge'}).interventions,41);
  assert.equal(list('a',{view:'attention'}).items[0].id,'job1');
  now=411;
  assert.equal(list('a',{view:'attention'}).items[0].id,'job42');
});

test('team totals never count held capacity as consumption or invent missing usage',()=>{
  const parts=[{state:'running',reserved:31,used:12},{state:'done',used:40,replyLimitReached:12},
    {state:'limit',used:0},{state:'failed',reserved:11},{state:'waiting',limit:1024}];
  assert.deepEqual(teamProgress(parts),{total:5,done:1,working:1,blocked:2,used:52,reserved:42,capped:1,measured:3});
});

test('open work appends whole new titles only and keeps the owner draft intact',()=>{
  const old='First task\nتسليم التقرير';
  const rows=[{brief:'FIRST   TASK'},{brief:'تسليم التقرير'},{brief:'New\r\nidea'},{brief:'New idea'},{brief:'x'.repeat(630)}];
  const result=appendOpenWork(old,rows);
  assert.deepEqual(result,{value:old+'\nNew idea',added:1,omitted:1});
  assert.equal(appendOpenWork(result.value,rows).added,0);
});

test('editor replacement uses literal text and prevents runaway expansion',()=>{
  assert.deepEqual(replaceInDraft('س.*س.*','.*','$&'),{count:2,value:'س$&س$&'});
  assert.deepEqual(replaceInDraft('abcdef','z','a'),{count:0});
  assert.deepEqual(replaceInDraft('abcdef','','a'),{count:0});
  assert.deepEqual(replaceInDraft('a'.repeat(64000),'a','b'.repeat(240)),{count:64000,tooLong:true});
});

test('research can prioritize page text without counting identical mirror excerpts twice',()=>{
  const rows=[
    {url:'https://mirror.org/',text:' EXAMPLE   result ',kind:'metadata'},
    {url:'https://www.example.org/a',text:'Example result',fetched:true},
    {url:'https://example.org/b',text:'Distinct',kind:'abstract'},
    {url:'https://third.org/',text:'Different passage',fetched:true},
    {url:'https://large.org/',text:'ك'.repeat(13000),fetched:true}
  ];
  assert.deepEqual(evidenceProfile(rows),{passages:3,abstracts:1,duplicates:1,metadata:1});
  assert.deepEqual([...passageSelection(rows)],[1,3,2]);
  assert.ok(evidence([...passageSelection(rows)].map(i=>rows[i])).bytes<=24000);
  assert.equal(passageSelection(Array.from({length:12},(_,i)=>({url:'https://example.org/'+i,text:String(i)}))).size,8);
});

test('app discovery recognizes cross-language work terms without mutating the catalog',()=>{
  const names=query=>catalog.filter(row=>appMatches(row,query)).map(row=>row[0]);
  assert.deepEqual(names('تَطبِيق Android'),['Developer']);
  assert.deepEqual(names('CTR حملات'),['Marketing']);
  assert.deepEqual(names('ترجم'),['Translator']);
  assert.deepEqual(names('srt'),['Writer']);
  assert.equal(names('').length,12);
});

test('assistant copy drops run IDs, tool grants, references and prior jobs',()=>{
  const profile={name:'م'.repeat(60),personality:'طريقتي',specialty:'التحرير',id:'owner',files:['private'],tools:['web_fetch'],recent:['secret']};
  const clone=duplicateStyle(profile,' · Copy');
  assert.deepEqual(clone,{name:'م'.repeat(53)+' · Copy',specialty:'التحرير',personality:'طريقتي'});
  assert.equal(profile.name.length,60);
});

test('local operating scenarios preserve fixed costs and sign without binary rounding',()=>{
  assert.deepEqual(salesScenarios(['500','300','50'],'10'),[
    {delta:-10,sales:'450.00',variable:'270.00',operating:'130.00'},
    {delta:0,sales:'500.00',variable:'300.00',operating:'150.00'},
    {delta:10,sales:'550.00',variable:'330.00',operating:'170.00'}
  ]);
  assert.equal(salesScenarios(['1.005','0','1.01'],'1')[1].operating,'-0.01');
  for(const row of [['1.005','0','1.01'],['10.245','0','0'],['999999999999.9999','999999999999.9849','0.01']]){
    assert.equal(metrics('Business',row).operatingResult,salesScenarios(row,10)[1].operating);
  }
  assert.equal(metrics('Marketing',['10.005','5','100','1']).CPC,'10.01');
  assert.equal(metrics('Business',['9.00','8.9999','1']).breakEvenSales,'90000.00');
  assert.throws(()=>salesScenarios(['0','1','1'],'10'),/base_sales/);
  for(const value of ['91','-5','1.2',''])assert.throws(()=>salesScenarios(['1','1','1'],value),/figures/);
});

test('creator subtitle drafts start at zero and end exactly on the requested second',()=>{
  const result=draftSubtitles('مرحبا\n\nأهلا يا صديقي\n<A>','75');
  assert.equal(result.words,5);
  assert.equal(result.cues,3);
  assert.match(result.text,/00:00:00,000 --> 00:00:15,400/);
  assert.match(result.text,/00:01:15,000\r\n&lt;A&gt;/);
  for(const [v,t] of [['1\n2','1'],['x','0'],['x','601'],['x --> y','5']])assert.throws(()=>draftSubtitles(v,t),/subtitles/);
});

test('active tasks expose owner-scoped lane categories without identifiers or raw wait reasons',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title,created);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,updated);
    CREATE TABLE task_reviews(id TEXT PRIMARY KEY,job,owner,kind,created,expires,state);
    CREATE TABLE task_lanes(job TEXT PRIMARY KEY,owner,workspace);
    CREATE TABLE task_independent(job TEXT PRIMARY KEY);
    CREATE TABLE agent_wait(job TEXT PRIMARY KEY,reason);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<7)
      INSERT INTO work SELECT 'job'||i,'a','agent','Report '||i,i FROM n;
    INSERT INTO agent_jobs SELECT id,user,CASE WHEN created<=2 THEN 'running' ELSE 'queued' END,created FROM work;
    INSERT INTO task_lanes VALUES('job1','a','SECRET'),('job2','other','SECRET');
    INSERT INTO task_independent VALUES('job3'),('job4');
    INSERT INTO agent_wait VALUES('job4','capacity'),('job5','privacy-wait'),('job6','SECRET');`);
  const list=taskCenter(db);
  const result=list('a',{view:'active'});
  assert.deepEqual(result.items.map(x=>x.lane),['shared','shared','privacy','capacity','text','primary','independent']);
  assert.doesNotMatch(JSON.stringify(result),/SECRET|other/);
  assert.ok(!Object.hasOwn(list('a').items[0],'lane'));
  assert.equal(list('b',{view:'active'}).items.length,0);
});
