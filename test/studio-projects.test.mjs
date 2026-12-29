import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateRawSync,crc32} from 'node:zlib';
import {appInstruction,inferTarget,targetFor,appRequest,appTargetFromTask,editInstruction} from '../public/studio-targets.js';
import {readApp,fromBrief,appBook,appPages,adoptRows} from '../public/interactive-app.js';
import {studioBrief} from '../public/studio-preview.js';
import {taskKind} from '../lib/task-routing.mjs';
import {projectZip} from '../lib/studio-project.mjs';
import {zipFiles} from '../lib/zip-files.mjs';

const en=(_,b)=>b;
test('Auto understands app creation and platforms without commandeering a normal coding task',()=>{
  for(const [prompt,expected] of [
    ['اعملي تطبيق مصاريف لآيفون','ios'],['عاوز تطبيق للعملاء على أندرويد','android'],
    ['Build an iPhone and Android task tracker','mobile'],['اعمل تطبيق للمخزون على الكمبيوتر','desktop'],
    ['أنشئ تطبيق ويب','web'],['Build a Windows app, not iOS','desktop'],['Build a checklist app','web'],
    ['Create an app for all platforms','all'],['محتاج تطبيق للمصاريف على الموبايل','web']
  ]){
    assert.equal(appRequest(prompt),true,prompt);
    assert.equal(targetFor(prompt),expected,prompt);
    const payload=studioBrief('app',prompt,en);
    assert.equal(taskKind(payload.title),'json');
    assert.equal(appTargetFromTask(payload.title)||'web',expected);
  }
  for(const s of ['How do I create a task app?','Write tests for my app','Build an API for an existing app',
    'Explain how to make an app','عاوز تقرير عن تطبيق أندرويد','مش عايز تطبيق','Compare desktop apps','اصلح كود تطبيق الهاتف',
    'I need a job application letter','Do I need an app?','Design a logo for my Android app','Make an app icon',
    'اعمل لي اعلان لتطبيق ايفون','هل أقدر أعمل تطبيق أندرويد؟','محتاج اعمل حساب في تطبيق فيسبوك']){
    assert.equal(appRequest(s),false,s);
  }
  assert.match(studioBrief('app','Build an app',en,'ios','ledger').title,/target=ios\. Use app=ledger\./);
  assert.match(studioBrief('app','Build an app',en,'auto','multi').title,/Use multiple pages\./);
  assert.ok(studioBrief('app','x'.repeat(1500),en,'auto','calculator').title.length<=2000);
  assert.equal(inferTarget('Mobile tracking'),null);
  assert.equal(appTargetFromTask(studioBrief('app','Build an iPhone tracker',en,'android').title),'android');
  assert.throws(()=>appInstruction('x','../bad'));
  assert.ok(studioBrief('app','x'.repeat(1500),en).title.length<=2000);
});
test('the platform belongs only to the root and survives page changes, data updates and revisions',()=>{
  const spec={...fromBrief('عايز تطبيق للمبيعات والمخزون والمهام',en),target:'desktop'};
  assert.equal(appPages(spec).length,3);
  const pages=appPages(spec);
  assert.ok(pages.every(p=>!Object.hasOwn(p,'target')));
  assert.equal(readApp(JSON.stringify(appBook(spec,pages.reverse()))).target,'desktop');
  const other={...spec,target:'ios',rows:[['Tea','in',1200]]};
  assert.equal(JSON.parse(adoptRows(spec,JSON.stringify(other))).target,'desktop');
  for(const target of ['auto','apk','../app',false,{},null]){
    assert.throws(()=>readApp(JSON.stringify({...spec,target})));
  }
  assert.throws(()=>readApp(JSON.stringify({...spec,pages:[{...pages[0],target:'web'}]})));
  assert.deepEqual(editInstruction('ضيف صفحة عملاء'),{page:'customers'});
  assert.deepEqual(editInstruction('Make it dark'),{theme:'night'});
  assert.deepEqual(editInstruction('غير اسم التطبيق متجري'),{title:'متجري'});
  assert.equal(editInstruction('delete all data'),null);
});
function unzip(buffer){
  let offset=0;const files=new Map();
  while(buffer.readUInt32LE(offset)===0x04034b50){
    const size=buffer.readUInt32LE(offset+18),length=buffer.readUInt16LE(offset+26);
    const start=offset+30+length,path=buffer.toString('utf8',offset+30,start);
    const data=inflateRawSync(buffer.subarray(start,start+size));
    assert.equal(crc32(data),buffer.readUInt32LE(offset+14));
    assert.ok(!files.has(path));files.set(path,data.toString());
    offset=start+size;
  }
  assert.equal(buffer.readUInt32LE(offset),0x02014b50);
  assert.equal(buffer.readUInt16LE(buffer.length-12),files.size);
  return files;
}
test('source bundles contain only design and controlled code, no persisted rows or private identifiers',()=>{
  const spec=fromBrief('Build a multi page app for sales, inventory and tasks',en);
  spec.title='</script><img src=x>';
  spec.rows=[['PRIVATE ROW','in',123]];
  spec.pages.at(-1).rows=[['PRIVATE TASK',true]];
  const item={id:'private-draft-id',category:'app',body:JSON.stringify(spec)};
  const all=unzip(projectZip(item,'all'));
  assert.ok(all.has('android/app/src/main/AndroidManifest.xml'));
  assert.ok(all.has('ios/StudioApp.swift')&&all.has('desktop/main.cjs')&&all.has('web/sw.js'));
  for(const [path,text] of all){
    assert.doesNotMatch(text,/PRIVATE ROW|PRIVATE TASK|private-draft-id/);
    if(path.endsWith('.html')){
      assert.match(text,/function runInstalled/);
      assert.doesNotMatch(text,/<img src=x>/);
    }
  }
  const phone=unzip(projectZip(item,'mobile'));
  assert.ok([...phone.keys()].every(p=>/^(android|ios)\//.test(p)));
  const build=x=>unzip(projectZip(x,'android')).get('app/build.gradle');
  assert.equal(build(item),build({...item,body:JSON.stringify({...spec,title:'Updated'})}));
  assert.notEqual(build(item),build({...item,id:'another-id'}));
  assert.throws(()=>projectZip({...item,category:'txt'},'ios'));
  assert.throws(()=>projectZip(item,'constructor'));
  for(const path of ['../key','/app','a//b','a/./b','a\\b','a\nx'])assert.throws(()=>zipFiles({[path]:'x'}));
});
