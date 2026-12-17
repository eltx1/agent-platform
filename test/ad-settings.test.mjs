import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {adSettings} from '../lib/ad-settings.mjs';
import {importWebSellers} from '../lib/import-web-sellers.mjs';
import {createHash} from 'node:crypto';

const operator={id:'operator_id'},subscriber={id:'ad_free'};
const seller='google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0';
const app='example.org, 123, reseller';
const surfaces={
  web:{enabled:true,feed:'/123,456/posts/in_feed-1',rail:'/123/desktop.rail',interval:3},
  pwa:{enabled:true,feed:'/777/pwa',rail:'',interval:20},
  android:{enabled:true,feed:'/999/app/android'},
  ios:{enabled:false,feed:'/999/app/ios'}
};
function fixture(t,seed){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE audit(id INTEGER PRIMARY KEY,actor TEXT,action TEXT,target TEXT,created INTEGER)');
  const open=seed=>adSettings(db,{admin:user=>user?.id===operator.id,entitlement:id=>({adfree:id===subscriber.id?1:0}),seed});
  const api=open(seed);
  return {db,open,api,read:()=>api.read(operator),write:patch=>api.write(operator,patch),
    audit:()=>db.prepare('SELECT * FROM audit ORDER BY id').all()};
}

const sha=source=>createHash('sha256').update(source).digest('hex');
test('web seller migration is exact, reversible, audited and limited to the first inventory rollout',t=>{
  const {db,api,open,read,write,audit}=fixture(t);
  const source=Buffer.from('OWNERDOMAIN=example.org\n# إعلان\n'+seller+'\n'+app);
  const run=mode=>importWebSellers(db,source,sha(source),mode);
  assert.throws(()=>run('--apply'),/untouched/);
  open({surfaces,files:{'app-ads.txt':app}});
  const first=read();
  assert.deepEqual(run('--check'),{version:1,bytes:source.length,sha256:sha(source)});
  assert.deepEqual(read(),first);
  assert.equal(audit().length,1);
  assert.equal(run('--apply').version,2);
  assert.deepEqual(read().surfaces,first.surfaces);
  assert.equal(read().enabled,first.enabled);
  assert.equal(api.file('app-ads.txt'),app);
  assert.deepEqual(Buffer.from(api.file('ads.txt')),source);
  assert.deepEqual(audit().map(e=>[e.actor,e.target]),[['system','imported → v1'],['system','ads.txt import → v2']]);
  assert.throws(()=>run('--apply'),/untouched/);
  assert.throws(()=>write({version:1,name:'ads.txt',content:app}),{code:'stale_ads'});
  assert.deepEqual(write({version:2,restore:1}).files,first.files);
  assert.throws(()=>run('--apply'),/untouched/);
});

test('web seller migration rejects altered bytes, concurrent saves and audit failures',t=>{
  const {db,read,open,write,audit}=fixture(t);
  const source=Buffer.from(seller);
  const apply=data=>importWebSellers(db,data,sha(data),'--apply');
  open({surfaces,files:{'app-ads.txt':app}});
  const before=read();
  assert.throws(()=>importWebSellers(db,source,sha(app),'--apply'),/differs/);
  assert.throws(()=>importWebSellers(db,source,sha(source),'--force'),/Choose/);
  for(const text of [seller+'\r\n','\uFEFF'+seller,'<html>',seller+'\n#'+'z'.repeat(128*1024)])
    assert.throws(()=>apply(Buffer.from(text)));
  assert.throws(()=>apply(Buffer.concat([source,Buffer.from('\n#'),Buffer.from([255])])),/change/);
  db.exec("CREATE TRIGGER prevent_log BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'audit failed'); END");
  assert.throws(()=>apply(source),/audit failed/);
  assert.deepEqual(read(),before);
  assert.equal(audit().length,1);
  db.exec('DROP TRIGGER prevent_log');
  importWebSellers(db,source,sha(source),'--check');
  const saved=write({version:1,enabled:false,surfaces});
  assert.throws(()=>apply(source),/untouched/);
  assert.deepEqual(read(),saved);
});

test('a web seller file already present in v1 is never overwritten by the operator import',t=>{
  const {db,open,read}=fixture(t);
  open({surfaces,files:{'app-ads.txt':app,'ads.txt':seller}});
  assert.throws(()=>importWebSellers(db,Buffer.from(app),sha(app),'--apply'),/untouched/);
  assert.equal(read().files['ads.txt'],seller);
});

test('fresh databases preserve direct placements without serving GAM paths or claiming seller files',t=>{
  const {api,read,audit}=fixture(t);
  assert.deepEqual(read(),{version:0,enabled:true,surfaces:{
    web:{enabled:true,feed:'',rail:'',interval:6},pwa:{enabled:true,feed:'',rail:'',interval:6},
    android:{enabled:true,feed:''},ios:{enabled:true,feed:''}
  },files:{'ads.txt':null,'app-ads.txt':null},history:[]});
  assert.equal(api.enabled('web'),true);
  assert.equal(api.enabled('bogus'),false);
  assert.equal(api.file('ads.txt'),null);
  assert.throws(()=>api.file('../ads.txt'),{status:400});
  assert.deepEqual(audit(),[]);
});

test('only the immutable admin identity can read, change or restore settings',t=>{
  const {api,audit,read}=fixture(t);
  for(const user of [null,{id:'other',admin:true,handle:operator.id}]){
    assert.throws(()=>api.read(user),{status:403,code:'forbidden'});
    for(const patch of [{enabled:false,surfaces},{name:'ads.txt',content:seller},{restore:0}]){
      assert.throws(()=>api.write(user,{version:0,...patch}),{status:403,code:'forbidden'});
    }
  }
  assert.equal(read().version,0);
  assert.deepEqual(audit(),[]);
});

test('global, per-platform, and entitlement gates suppress paths and do not expose other settings',t=>{
  const {api,write}=fixture(t,{files:{'ads.txt':seller}});
  const first=write({version:0,enabled:true,surfaces});
  assert.equal(first.version,1);
  assert.deepEqual(api.delivery(null,'web'),surfaces.web);
  assert.deepEqual(api.delivery({id:'unpaid'},'pwa'),surfaces.pwa);
  assert.deepEqual(api.delivery(operator,'android'),{...surfaces.android,rail:'',interval:6});
  assert.equal(api.enabled('ios'),false);
  for(const surface of ['ios','unknown','__proto__','constructor',null])assert.deepEqual(api.delivery(null,surface),{enabled:false});
  for(const surface of Object.keys(surfaces))assert.deepEqual(api.delivery(subscriber,surface),{enabled:false});
  const second=write({version:1,enabled:false,surfaces});
  assert.deepEqual(second.surfaces,surfaces);
  for(const surface of Object.keys(surfaces)){
    assert.equal(api.enabled(surface),false);
    assert.deepEqual(api.delivery(null,surface),{enabled:false});
  }
  assert.equal(api.file('ads.txt'),seller);
});

test('malformed configurations never publish, including on unused platforms',t=>{
  const {write,read,audit}=fixture(t);
  const submit=changes=>write({version:0,enabled:true,surfaces,...changes});
  for(const body of [null,[],{},'x',{version:null},{version:'0'},{version:-1},{version:0.5},{version:0},
    {version:0,enabled:false,surfaces,files:{}},{version:0,name:'robots.txt',content:seller},
    {version:0,restore:0,enabled:true},{version:0,restore:'0'}])assert.throws(()=>write(body),{status:400});
  for(const patch of [{enabled:1},{surfaces:{}},{surfaces:{...surfaces,x:{}}},{surfaces:{...surfaces,web:null}},
    {surfaces:{...surfaces,ios:{...surfaces.ios,script:'custom'}}}])assert.throws(()=>submit(patch),{status:400});
  for(const field of [{enabled:'on'},...[2,21,3.4,NaN,Infinity,'6'].map(interval=>({interval}))]){
    assert.throws(()=>submit({surfaces:{...surfaces,web:{...surfaces.web,...field}}}),{status:400});
  }
  for(const surface of ['ios','android']){
    const trial={...surfaces,[surface]:{enabled:true,feed:'/21775744923/example/fixed-size-banner'}};
    assert.throws(()=>submit({surfaces:trial}),{status:400,code:'invalid_ad_unit'});
  }
  for(const path of [null,1,false,'/0/ad','/123,4,5/name','//evil.com/unit','/123/../x','/1/.','/1/a//b','/1/a?b',
    'https://example.org','/1/ads\n','/1/a"','/1/<script>','/1/%2e%2e','/1/'+('a'.repeat(101)),
    '/1/'+('abcdefghijklmnopqrstuvwxy/'.repeat(9))+'x'.repeat(30)]){
    for(const [surface,key] of [['web','rail'],['pwa','feed'],['ios','feed']]){
      const proposal={...surfaces,[surface]:{...surfaces[surface],[key]:path}};
      assert.throws(()=>submit({surfaces:proposal}),{status:400,code:'invalid_ad_unit'});
    }
  }
  assert.equal(read().version,0);
  assert.deepEqual(audit(),[]);
});

test('seller declarations preserve IAB syntax, comments, extensions, and independent files',t=>{
  const {write,read,api,audit}=fixture(t);
  const lines=['# إعلان',seller+' # direct','',app+';ext=1','another.example, id%20one, RESELLER',
    'OWNERDOMAIN = example.net','CONTACT=sales@example.net','INVENTORYPARTNERDOMAIN=test.tld',
    'SUBDOMAIN = news.example.net','managerdomain=provider.net','MANAGERDOMAIN=others.test, EG',''];
  const first=write({version:0,name:'ads.txt',content:'\uFEFF'+lines.join('\r\n')});
  assert.equal(first.files['ads.txt'],lines.join('\n'));
  assert.equal(first.files['app-ads.txt'],null);
  const second=write({version:1,name:'app-ads.txt',content:app});
  assert.deepEqual(second,read());
  assert.equal(api.file('app-ads.txt'),app);
  assert.equal(api.file('ads.txt'),lines.join('\n'));
  assert.deepEqual(second.history.map(e=>e.action),['ads.txt','initial']);
  assert.ok(audit().every(row=>row.action==='ads'&&row.actor===operator.id));
  assert.doesNotMatch(JSON.stringify(audit()),/pub-|example\.net/);
});

test('invalid, script-bearing or oversized files leave the published copy intact',t=>{
  const {write,read,api}=fixture(t,{files:{'ads.txt':seller}});
  const publish=content=>write({version:0,name:'ads.txt',content});
  for(const content of [null,false,[],{},'', ' # comment only','OWNERDOMAIN=example.org','not an entry',
    'google.com, 1234, DIRECT','GOOGLE.COM,pub-123456789012345,RESELLER','domain, id, DIRECT',
    'a..com, id, DIRECT','https://ads.example, id, DIRECT','-x.test, id, DIRECT','x.test,,DIRECT',
    'x.test,id 1,RESELLER','x.test,id,DIRECT1','x.test,id,RESELLER,cert,extra',seller+'\n#<script>',
    seller+'\n#\x00',seller+'\n#\ud800',seller+'\nOWNERDOMAIN=https://example.org',seller+'\nSUBDOMAIN=',
    seller+'\nMANAGERDOMAIN=one.test, usa',seller+'\nMANAGERDOMAIN=one.test, EG\nMANAGERDOMAIN=two.test,eg']){
    assert.throws(()=>publish(content),{status:400,code:'invalid_ads_txt'});
  }
  assert.throws(()=>publish(seller+'\n#'+'ص'.repeat(65536)),{status:413,code:'too_large'});
  assert.equal(api.file('ads.txt'),seller);
  assert.equal(read().version,0);
});

test('revisions restore the complete snapshot without overwriting later changes or resetting on reopen',t=>{
  const seed={enabled:false,surfaces:{android:{feed:'/1/original'}},files:{'ads.txt':seller}};
  const {write,read,open}=fixture(t,seed);
  const original=read();
  assert.deepEqual(original.surfaces.android,{feed:'/1/original',enabled:true});
  write({version:0,enabled:true,surfaces});
  write({version:1,name:'ads.txt',content:app});
  const before=write({version:2,name:'app-ads.txt',content:seller});
  assert.throws(()=>write({version:2,restore:1}),{status:409,code:'stale_ads'});
  assert.throws(()=>write({version:0,name:'ads.txt',content:seller}),{status:409,code:'stale_ads'});
  assert.throws(()=>write({version:3,restore:3}),{status:404,code:'not_found'});
  assert.deepEqual(read(),before);
  const restored=write({version:3,restore:0});
  assert.deepEqual({...restored,version:0,history:[]},original);
  assert.deepEqual(restored.history.map(e=>e.version),[3,2,1,0]);
  const reopened=open({files:{'ads.txt':app}});
  assert.deepEqual(reopened.read(operator),restored);
  const undone=reopened.write(operator,{version:4,restore:3});
  assert.equal(undone.version,5);
  assert.deepEqual({...undone,version:3,history:before.history},before);
});

test('bounded retention prunes old snapshots and does not re-insert a seed after restart',t=>{
  const {write,read,open,db}=fixture(t);
  for(let version=0;version<24;version++)write({version,enabled:version%2===0,surfaces});
  assert.equal(read().history.length,20);
  assert.equal(db.prepare('SELECT count(*) n FROM ad_revisions').get().n,21);
  const reopened=open({enabled:true});
  assert.equal(reopened.enabled('web'),false);
  assert.throws(()=>write({version:24,restore:0}),{status:404,code:'not_found'});
  assert.equal(write({version:24,restore:4}).version,25);
});

test('audit errors roll back publishing, history and restore together',t=>{
  const {db,read,write}=fixture(t);
  const before=write({version:0,name:'ads.txt',content:seller});
  db.exec("CREATE TRIGGER no_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'unavailable'); END");
  assert.throws(()=>write({version:1,enabled:false,surfaces}),/unavailable/);
  assert.throws(()=>write({version:1,restore:0}),/unavailable/);
  assert.deepEqual(read(),before);
  db.exec('DROP TRIGGER no_audit');
  assert.equal(write({version:1,restore:0}).version,2);
});

test('independent database connections see changes immediately and old editors cannot clobber a newer revision',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-ad-settings-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  function connect(){
    const db=new DatabaseSync(join(dir,'ad-settings.sqlite'));
    db.exec('CREATE TABLE IF NOT EXISTS audit(actor TEXT,action TEXT,target TEXT,created INTEGER)');
    const api=adSettings(db,{admin:user=>user.id===operator.id,entitlement:()=>({adfree:false})});
    return {db,api};
  }
  const a=connect(),b=connect();
  try{
    const first=b.api.read(operator);
    a.api.write(operator,{version:0,name:'app-ads.txt',content:app});
    assert.equal(b.api.file('app-ads.txt'),app);
    assert.throws(()=>b.api.write(operator,{version:first.version,enabled:true,surfaces}),{status:409,code:'stale_ads'});
    b.api.write(operator,{version:1,enabled:true,surfaces});
    assert.deepEqual(a.api.delivery(null,'web'),surfaces.web);
  }finally{a.db.close();b.db.close()}
  const c=connect();
  try{
    assert.equal(c.api.read(operator).version,2);
    assert.equal(c.api.file('app-ads.txt'),app);
    assert.equal(c.api.write(operator,{version:2,restore:0}).files['app-ads.txt'],null);
  }finally{c.db.close()}
});

test('an invalid archived snapshot cannot change inventory or publish a malformed seller declaration',t=>{
  const {db,read,write}=fixture(t);
  const saved=write({version:0,enabled:false,surfaces});
  db.prepare('UPDATE ad_revisions SET web_file=? WHERE version=0').run('<html>');
  assert.throws(()=>write({version:1,restore:0}),{status:400,code:'invalid_ads_txt'});
  db.exec("UPDATE ad_revisions SET web_file=NULL,surfaces='{}' WHERE version=0");
  assert.throws(()=>write({version:1,restore:0}),{status:400});
  assert.deepEqual(read(),saved);
});

test('a pristine blank rollout imports publisher inventory exactly once and remains reversible',t=>{
  const {db,open,read,write,audit}=fixture(t);
  const before=read();
  const seed={surfaces,files:{'ads.txt':seller,'app-ads.txt':app}};
  const api=open(seed);
  const snapshot=read();
  assert.equal(snapshot.version,1);
  assert.deepEqual(snapshot.surfaces,surfaces);
  assert.deepEqual(snapshot.files,seed.files);
  assert.deepEqual(snapshot.history.map(x=>[x.version,x.action]),[[0,'initial']]);
  assert.equal(api.delivery(null,'web').feed,surfaces.web.feed);
  assert.equal(api.file('app-ads.txt'),app);
  assert.equal(db.prepare('SELECT action FROM ad_revisions WHERE version=1').get().action,'imported');
  assert.equal(db.prepare('SELECT count(*) n FROM ad_inventory_import').get().n,1);
  assert.deepEqual(open(seed).read(operator),snapshot);
  assert.deepEqual(open({files:{'ads.txt':app}}).read(operator),snapshot);
  assert.deepEqual(audit().map(e=>[e.actor,e.action,e.target]),[['system','ads','imported → v1']]);
  assert.throws(()=>write({version:0,enabled:false,surfaces}),{status:409,code:'stale_ads'});
  const restored=write({version:1,restore:0});
  assert.equal(restored.version,2);
  assert.deepEqual({...restored,version:0,history:[]},before);
  assert.deepEqual(open(seed).read(operator),restored);
});

test('empty inventory never consumes a rollout import and settings alone cannot reset the console',t=>{
  const {open,read,db}=fixture(t);
  const empty=read();
  for(const seed of [{},{enabled:true},{enabled:false},{surfaces:empty.surfaces},{files:empty.files}]){
    assert.deepEqual(open(seed).read(operator),empty);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM ad_inventory_import').get().n,0);
  const result=open({surfaces:{ios:{feed:'/1/mobile'}}}).read(operator);
  assert.equal(result.version,1);
  assert.equal(result.surfaces.ios.feed,'/1/mobile');
});

test('nonblank initial data and all admin revisions take precedence over later publisher seeds',t=>{
  for(const first of [{enabled:false},{files:{'app-ads.txt':app}},{files:{'ads.txt':app}},
    {surfaces:{web:{feed:'/1/existing'}}},{surfaces:{ios:{enabled:false}}},{surfaces:{pwa:{interval:4}}}]){
    const {read,open}=fixture(t,first);
    const before=read();
    assert.equal(before.version,0);
    assert.deepEqual(open({surfaces,files:{'ads.txt':seller}}).read(operator),before);
  }
  const {write,open,read}=fixture(t);
  const saved=write({version:0,enabled:true,surfaces:read().surfaces});
  assert.deepEqual(open({surfaces}).read(operator),saved);
});

test('an import marker or retained admin audit blocks reseeding even when only blank revision zero remains',t=>{
  const {db,read,open}=fixture(t);
  const before=read();
  db.exec("INSERT INTO audit(actor,action,target,created) VALUES('operator','ads','settings',1)");
  assert.deepEqual(open({surfaces}).read(operator),before);
  db.exec('DELETE FROM audit; INSERT INTO ad_inventory_import VALUES(1,1)');
  assert.deepEqual(open({surfaces}).read(operator),before);
});

test('invalid rollout or failed audit does not claim the import marker or change the active configuration',t=>{
  const {db,read,open}=fixture(t);
  const before=read();
  assert.throws(()=>open({surfaces,files:{'ads.txt':'<html>'}}),{code:'invalid_ads_txt'});
  assert.throws(()=>open({surfaces:{ios:{feed:'bad'}}}),{code:'invalid_ad_unit'});
  db.exec("CREATE TRIGGER prevent_import BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT,'audit failed'); END");
  assert.throws(()=>open({surfaces}),/audit failed/);
  assert.deepEqual(read(),before);
  assert.equal(db.prepare('SELECT count(*) n FROM ad_inventory_import').get().n,0);
  db.exec('DROP TRIGGER prevent_import');
  assert.equal(open({files:{'ads.txt':seller}}).read(operator).version,1);
});

test('Lord AI production inventory matches the device builds, respects exemptions and preserves web sellers',async t=>{
  const {publisherInventory,inventorySeed}=await import('../lib/publisher-inventory.mjs');
  const {readFileSync}=await import('node:fs');
  assert.deepEqual(publisherInventory.apps,JSON.parse(readFileSync(new URL('../mobile/gam-app-ids.json',import.meta.url))));
  const {open,read,write}=fixture(t);
  const api=open(inventorySeed);
  assert.equal(api.file('ads.txt'),null);
  assert.equal(api.file('app-ads.txt'),'google.com, pub-9084804396784050, DIRECT, f08c47fec0942fa0\n');
  const paths=new Set();
  for(const [channel,expected] of Object.entries(publisherInventory.defaults)){
    assert.deepEqual(api.delivery(subscriber,channel),{enabled:false});
    for(const [slot,path] of Object.entries(expected)){
      assert.match(path,/^\/23374456398\/LordAI\/[a-z_]+$/);
      assert.equal(api.delivery(null,channel)[slot],path);
      paths.add(path);
    }
  }
  assert.equal(paths.size,6);
  write({enabled:false,surfaces:read().surfaces,version:1});
  assert.deepEqual(open(inventorySeed).delivery(null,'android'),{enabled:false});
});
