import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {iosProject} from '../lib/studio-ios.mjs';

const id='app17e1ce88';
const book={
  title:'متجري 🛍️',language:'ar',theme:'night',home:'المبيعات',
  app:'ledger',columns:['البيان','المبلغ'],rows:[['كرسي','in',1050],['ورق','out',99]],unit:'EGP',
  pages:[
    {title:'سجل',app:'register',columns:['أ','ب'],rows:[['صندوق','صغير']]},
    {title:'مهام',app:'tasks',columns:['المهمة'],rows:[['تغليف',true]]},
    {title:'حساب',app:'calculator',columns:['س','ص'],rows:[],operation:'ratio',unit:'%'}
  ]
};
const project='StudioApp.xcodeproj/project.pbxproj';

test('native iOS export normalizes all page types without rewriting the Studio definition',()=>{
  const initial=structuredClone(book);
  const files=iosProject(book,id);
  assert.deepEqual(initial,book);
  const design=JSON.parse(files['Design.json']);
  assert.deepEqual([design.title,design.theme,design.language],[book.title,book.theme,book.language]);
  assert.deepEqual(design.pages.map(p=>p.title),[book.home,...book.pages.map(p=>p.title)]);
  assert.deepEqual(design.pages[0].rows,[
    {fields:['كرسي'],cents:1050,expense:false,done:false},
    {fields:['ورق'],cents:99,expense:true,done:false}
  ]);
  assert.deepEqual(design.pages[1].rows[0].fields,['صندوق','صغير']);
  assert.deepEqual(design.pages[2].rows[0],{fields:['تغليف'],cents:0,expense:false,done:true});
  assert.deepEqual(design.pages[3],book.pages[2]);
  assert.deepEqual(iosProject(book,id),files);
});

test('iOS never interpolates draft text into Swift, file paths, or Xcode settings',()=>{
  const payload='"); $(SRCROOT) \\(42) </script> #if DEBUG';
  const spec={app:'tasks',columns:['Task'],title:'Inbox',language:'en',theme:'mint',rows:[]};
  const {['Design.json']:seed,...fixed}=iosProject(spec,id);
  const {['Design.json']:data,...changed}=iosProject({...spec,title:payload,rows:[[payload,false]]},id);
  assert.deepEqual(changed,fixed);
  assert.equal(JSON.parse(data).pages[0].rows[0].fields[0],payload);
  assert.equal(JSON.parse(seed).pages[0].title,spec.title);
  assert.doesNotMatch(fixed[project],/PBXShellScript|XCRemoteSwiftPackageReference/);
  assert.doesNotMatch(fixed['StudioApp.swift'],/URLSession|WKWebView|https?:/);
  for(const bad of ['','app12345678; RUN = 1','app12345678\n','../app12345678',null]){
    assert.throws(()=>iosProject(spec,bad),/app/);
  }
  assert.throws(()=>iosProject({...book,script:'no'},id),/app/);
});

test('Xcode project links all objects, the Swift source and the seed resource',()=>{
  const files=iosProject(book,id);
  const text=files[project];
  const refs=[...text.matchAll(/\b[A-F0-9]{24}\b/g)].map(m=>m[0]);
  const definitions=[...text.matchAll(/^\s*([A-F0-9]{24}) = \{/gm)].map(m=>m[1]);
  assert.deepEqual(new Set(refs),new Set(definitions));
  assert.equal(definitions.length,new Set(definitions).size);
  assert.match(text,/PRODUCT_BUNDLE_IDENTIFIER = net\.lordai\.studio\.app17e1ce88;/);
  for(const file of ['StudioApp.swift','Design.json']){
    assert.ok(files[file]);
    assert.ok(text.includes('path = '+file+';'));
  }
});

test('Xcode builds the generated iPhone and iPad project without a simulator or signing',
    {skip:process.platform!=='darwin'},()=>{
  const dir=mkdtempSync(join(tmpdir(),'studio-ios-'));
  try{
    const files=iosProject(book,id);
    for(const [name,body] of Object.entries(files)){
      mkdirSync(dirname(join(dir,name)),{recursive:true});
      writeFileSync(join(dir,name),body);
    }
    execFileSync('xcodebuild',['-quiet','-project','StudioApp.xcodeproj','-target','StudioApp',
      '-configuration','Debug','-sdk','iphoneos','CODE_SIGNING_ALLOWED=NO','CODE_SIGNING_REQUIRED=NO',
      'CONFIGURATION_BUILD_DIR='+join(dir,'output'),'build'],{cwd:dir,stdio:'inherit'});
    const bundle=join(dir,'output','StudioApp.app');
    assert.ok(readFileSync(join(bundle,'StudioApp')).length>0);
    assert.equal(readFileSync(join(bundle,'Design.json'),'utf8'),files['Design.json']);
  }finally{rmSync(dir,{recursive:true,force:true})}
});
