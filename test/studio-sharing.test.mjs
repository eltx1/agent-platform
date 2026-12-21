import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {workspace} from '../lib/lord-workspace.mjs';
import {studioDraft,studioBrief} from '../public/studio-preview.js';
import {readCsv} from '../public/agent-csv.js';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('owner'),('reader');CREATE TABLE work(id TEXT PRIMARY KEY);");
  let now=40000;
  const w=workspace(db,{canUse:()=>true,now:()=>now});
  const save={kind:'draft',action:'save',category:'xlsx',name:'Private filename',body:'Name,Total\nأحمد,50'};
  const link={action:'shareDraft',...w.action('owner',save),preview:save.body,hours:24,confirm:true};
  return {w,save,link,advance:date=>{now=date}};
}
test('shared draft snapshot requires owner, exact preview, explicit confirmation, supported lifetime and current revision',t=>{
  const {w,save,link}=fixture(t);
  for(const change of [{revision:99},{revision:undefined},{preview:'omitted rows'}])
    assert.throws(()=>w.action('owner',{...link,...change}),/stale/);
  for(const change of [{confirm:false},{hours:0},{hours:900}])
    assert.throws(()=>w.action('owner',{...link,...change}),/invalid/);
  assert.throws(()=>w.action('reader',link),/not_found/);
  const memory=w.action('owner',{...save,kind:'memory',category:'decision'});
  assert.throws(()=>w.action('owner',{...link,...memory}),/not_found/);
  const issued=w.action('owner',link);
  const edit=w.action('owner',{...save,id:link.id,revision:1,body:'Name,Total\nUpdated,151'});
  assert.throws(()=>w.action('owner',link),/stale/);
  assert.deepEqual({...w.view(issued.key)},{result:save.body,category:'xlsx',expires:issued.expires});
  assert.deepEqual(w.action('reader',{action:'links'}).items,[]);
  const links=w.action('owner',{action:'links'}).items;
  assert.equal(links.length,1);assert.equal(links[0].revision,1);
  assert.ok(!JSON.stringify(links).includes(issued.key));
  assert.throws(()=>w.action('reader',{action:'revoke',id:issued.id}),/not_found/);
  w.action('owner',{action:'delete',kind:'draft',id:edit.id,revision:edit.revision});
  assert.throws(()=>w.view(issued.key),/not_found/);
  assert.equal(w.action('owner',{action:'links'}).items.length,0);
});
test('revoke targets only the selected draft link and expiration is enforced on every anonymous read',t=>{
  const {w,link,advance}=fixture(t);
  const a=w.action('owner',link),b=w.action('owner',{...link,hours:720});
  assert.notEqual(a.key,b.key);
  w.action('owner',{action:'revoke',id:a.id});
  assert.throws(()=>w.view(a.key),/not_found/);
  advance(b.expires-1);
  assert.equal(w.view(b.key).result,link.preview);
  advance(b.expires);
  assert.throws(()=>w.view(b.key),/not_found/);
  assert.deepEqual(w.action('owner',{action:'links'}).items,[]);
});
test('link quota is bounded and expired draft links release capacity',t=>{
  const {w,link,advance}=fixture(t);
  for(let i=0;i<60;i++)w.action('owner',link);
  assert.throws(()=>w.action('owner',link),/library_full/);
  advance(86440000);
  assert.equal(w.view(w.action('owner',link).key).result,link.preview);
});
test('chat recognizes a whole artifact, quotes CSV values and keeps mixed, incomplete and large sources intact',()=>{
  const table='| Name | Quantity |\n| --- | :---: |\n| "One, two" | =1+2 |';
  const draft=studioDraft(table);
  assert.equal(draft.category,'xlsx');
  assert.deepEqual(readCsv(draft.body),[['Name','Quantity'],['"One, two"','=1+2']]);
  assert.equal(studioDraft('\x60\x60\x60csv\nname,price\nTea,2\n\x60\x60\x60').category,'xlsx');
  assert.equal(studioDraft('\x60\x60\x60pptx\nHello\n---\nWorld\n\x60\x60\x60').category,'pptx');
  assert.equal(studioDraft('"Product","Units"\r\n"Tea","2"\r\n').category,'xlsx');
  assert.equal(studioDraft('```slides\nTitle\nBody\nmissing end line```').category,'docx');
  const spec={theme:'ink',language:'ar',brand:'ألف',title:'وصف',summary:'مقدمة',button:'تابع',sections:[{title:'عنوان',body:'نص'}]};
  assert.equal(studioDraft(JSON.stringify(spec)).category,'site');
  for(const value of [table+'\nComment',table+'\n| partial |',table.replace('=1+2','a\\|b'),JSON.stringify({...spec,theme:'bad'}),'\x60\x60\x60csv\none\n\x60\x60\x60','a'.repeat(64001)])
    assert.deepEqual(studioDraft(value),{category:'docx',body:value});
});


test('Studio generation uses the existing three agent formats and keeps the full brief within admission limits',()=>{
  for(const [category,format] of Object.entries({xlsx:'csv',site:'site',docx:'txt',pptx:'txt',txt:'txt'})){
    for(const t of [(a,b)=>a,(a,b)=>b]){
      const item=studioBrief(category,'X'.repeat(1500),t);
      assert.deepEqual(Object.keys(item),['format','title']);
      assert.equal(item.format,format);
      assert.ok(item.title.startsWith('X'.repeat(1500))&&item.title.length<2000);
      if(category==='pptx')assert.ok(item.title.includes('```slides'));
    }
  }
  assert.throws(()=>studioBrief('unknown','Data',(a,b)=>b),/format/);
});
