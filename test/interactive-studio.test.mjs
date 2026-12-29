import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {appPages,appBook,adoptRows,appIntent,fromBrief,readApp,appHTML} from '../public/interactive-app.js';
import {studioDraft,studioBrief} from '../public/studio-preview.js';
import {asDeck,asWeb,asSheet,convert,csvShape} from '../public/transform.js';
import {readCsv} from '../public/agent-csv.js';
import {workspace} from '../lib/lord-workspace.mjs';
import {transformFile,transformSupport} from '../lib/transform.mjs';
import {appPreview} from '../lib/app-preview.mjs';

const t=(_,en)=>en;
const ledger=fromBrief('اعملي لوحة لحساب الأرباح والمصاريف بالجنيه',t);
const body=JSON.stringify({...ledger,rows:[['ورق','out',555],['بضاعة','in',8900]]});

test('a local brief selects a bounded, editable data model without inventing transactions',()=>{
  assert.equal(appIntent('اعملي لوحة لحساب الأرباح والمصاريف'),true);
  assert.equal(appIntent('Please explain an app'),false);
  assert.equal(ledger.language,'ar');
  assert.equal(ledger.unit,'EGP');
  assert.equal(ledger.app,'ledger');
  assert.deepEqual(ledger.rows,[]);
  const inventory=fromBrief('Build a dark inventory register\ncolumns Item, Quantity, Cost',t);
  assert.deepEqual(inventory.columns,['Item','Quantity','Cost']);
  assert.equal(inventory.theme,'night');
  assert.equal(fromBrief('Build a study tracker',t).app,'tasks');
  assert.equal(fromBrief('Percentage calculator',t).operation,'ratio');
  assert.equal(fromBrief('حاسبة ضرب',t).operation,'product');
  const request=studioBrief('app','x'.repeat(1500),t);
  assert.equal(request.format,'txt');assert.ok(request.title.length<=2000);
  for(const input of [body,'```lord-app\n'+body+'\n```','```json\n'+body+'\n```'])
    assert.deepEqual(studioDraft(input),{category:'app',body});
  for(const input of [body+'\nMore text','```html\n'+body+'\n```',JSON.stringify({...ledger,script:'alert(1)'})])
    assert.deepEqual(studioDraft(input),{category:'docx',body:input});
});

test('Arabic and English page briefs generate editable flat definitions and preserve single-page drafts',()=>{
  const shop=fromBrief('اعملي تطبيق متعدد الصفحات لمبيعات المحل والمخزون والمهام وحاسبة النسبة بالجنيه',t);
  assert.equal(shop.language,'ar');
  assert.equal(shop.unit,'EGP');
  assert.deepEqual(appPages(shop).map(p=>p.app),['ledger','register','tasks','calculator']);
  assert.deepEqual(shop.pages[0].columns,['الصنف','الكمية','السعر']);
  assert.equal(shop.pages[2].operation,'ratio');
  assert.ok(appPages(shop).every(p=>!p.rows.length));
  const en=fromBrief('Build a multi-page dark app named Sales, with customers and inventory',t);
  assert.equal(en.theme,'night');
  assert.equal(en.title,'Sales');
  assert.deepEqual(en.pages.map(p=>p.title),['Customers','Inventory']);
  assert.deepEqual(appBook(ledger,appPages(ledger)),ledger);
  assert.deepEqual(appBook(shop,appPages(shop)),shop);
  assert.equal(studioDraft(JSON.stringify(shop)).category,'app');
  assert.ok(fromBrief('Store',t,'multi').pages.length);
  assert.equal(fromBrief('Build a multi-page app',t,'tasks').pages,undefined);
  const prompt=studioBrief('app','multiple pages '.padEnd(1500,'x'),t);
  assert.ok(prompt.title.length<=2000);assert.match(prompt.title,/"home"/);
  const reordered=appBook(shop,appPages({...shop,columns:['الأرباح','المصاريف']}).reverse());
  const draft=studioDraft(JSON.stringify(reordered));
  assert.deepEqual(JSON.parse(draft.body).pages.at(-1).columns,['البيان','المبلغ']);
});

test('a preview can update rows on each page but cannot change the design or introduce nested apps',()=>{
  const tasks={app:'tasks',title:'Orders',columns:['Task'],rows:[]};
  const spec={...ledger,home:'Cash',pages:[tasks]};
  const edited={...spec,title:'changed',home:'changed',rows:[['Paper','out',450]],
    pages:[{...tasks,title:'changed',columns:['Changed'],rows:[['Buy more',true]]}]};
  const adopted=readApp(adoptRows(spec,JSON.stringify(edited)));
  assert.deepEqual(adopted,{...spec,rows:edited.rows,pages:[{...tasks,rows:[['Buy more',true]]}]});
  assert.throws(()=>adoptRows(spec,body));
  assert.deepEqual(readApp(JSON.stringify({...spec,pages:Array(5).fill(tasks)})).pages.length,5);
  for(const patch of [{home:''},{home:null},{pages:[]},{pages:null},{pages:Array(6).fill(tasks)},
    {pages:[null]},{pages:[{...tasks,pages:[]}]},{pages:[{...tasks,theme:'mint'}]},
    {pages:[{...tasks,script:'alert(1)'}]},{pages:[{...tasks,rows:[['Bad',1]]}]}]){
    assert.throws(()=>readApp(JSON.stringify({...spec,...patch})));
  }
  const text='</script><img src=x>';
  const file=appHTML(JSON.stringify({...spec,pages:[{...tasks,title:text,rows:[[text,false]]}]}));
  assert.doesNotMatch(file,/<img src=x>/);
  assert.match(file,/function runPage/);
});

test('generated ledgers separate amount and description from accounting totals and preserve manual labels',()=>{
  const prompt=studioBrief('app','اعمل لوحة مالية',t);
  assert.match(prompt.title,/البيان/);
  for(const [language,columns] of [['ar',['الأرباح','المصاريف']],['ar',['الإيرادات','المصروفات']],['en',['Income','Expense']],['en',['Amount','Amount']]]){
    const input=JSON.stringify({...ledger,language,columns,rows:[['Books','out',255]]});
    const parsed=JSON.parse(studioDraft(input,'txt').body);
    assert.deepEqual(parsed.columns,language==='ar'?['البيان','المبلغ']:['Description','Amount']);
    assert.deepEqual(parsed.rows,[['Books','out',255]]);
    assert.equal(studioDraft(input,'app').body,input);
  }
  const custom=JSON.stringify({...ledger,columns:['نوع الخدمة','عدد الجنيهات']});
  assert.equal(studioDraft(custom).body,custom);
});

test('typed app validation rejects unknown options, malformed rows, controls and unsafe totals',()=>{
  assert.deepEqual(readApp(body).rows[1],['بضاعة','in',8900]);
  for(const bad of [{app:'javascript'},{theme:'url()'},{title:'\u202eTest'}, {language:'xx'},{columns:[]},
    {columns:['one','two','three']},{rows:[['x','out',1.2]]},{rows:[['x','out',-1]]},
    {rows:[['x','out',1000000000000]]},{rows:[['x','wrong',1]]},{rows:[['x','in',0]]},
    {rows:Array(201).fill(['x','in',1])},{rows:[['x','in',1,'surprise']]},{operation:'sum'},
    {url:'https://other.example'},{constructor:{}},{['__proto__']:{}}]){
    assert.throws(()=>readApp(JSON.stringify({...ledger,...bad})));
  }
  assert.throws(()=>readApp(' '.repeat(64000)+body));
  assert.throws(()=>readApp(JSON.stringify({...fromBrief('tasks',t),rows:[['ok',1]]})));
  assert.throws(()=>readApp(JSON.stringify({...fromBrief('inventory',t),rows:[['incomplete']]})));
  assert.throws(()=>readApp(JSON.stringify({...fromBrief('calculator',t),operation:'eval'})));
});

test('preview shell uses fresh nonces, a constrained message channel and no per-member data',()=>{
  function load(){
    const headers={};
    appPreview({setHeader:(k,v)=>headers[k]=v,writeHead:(status,h)=>Object.assign(headers,h),end:html=>headers.html=html});
    return headers;
  }
  const a=load(),b=load(),policy=a['Content-Security-Policy'];
  assert.notEqual(a.html,b.html);
  assert.equal(a['Cache-Control'],'no-store');
  for(const directive of ['sandbox allow-scripts',"default-src 'none'","connect-src 'none'","frame-ancestors 'self'","form-action 'none'"])
    assert.ok(policy.includes(directive));
  assert.doesNotMatch(policy,/allow-same-origin|unsafe-inline|unsafe-eval/);
  assert.match(a.html,/e.source!==parent/);assert.match(a.html,/port\.onmessage/);
  assert.doesNotMatch(a.html,/بضاعة|localStorage|innerHTML|eval\(|\bfetch\(/);
  const attack='</script><script>globalThis.secret=5</script>';
  const html=appHTML(JSON.stringify({...ledger,title:attack,rows:[[attack,'in',3]]}));
  assert.doesNotMatch(html,/<script>globalThis|unsafe-inline|https?:\/\//);
  const data=html.match(/id="data">([\s\S]*?)<\/script>/)[1];
  assert.equal(readApp(data).title,attack);assert.equal(readApp(data).rows[0][0],attack);
});

test('workspace save, restore and transformation enforce ownership and keep private edits immutable',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('a'),('b');CREATE TABLE work(id TEXT PRIMARY KEY);");
  const w=workspace(db,{canUse:()=>true});
  const save={action:'save',kind:'draft',category:'app',name:'Ledger',body};
  const {id}=w.action('a',save);
  assert.throws(()=>w.action('a',{...save,body:'{"app":"invalid"}'}),{status:400});
  assert.throws(()=>w.action('b',{action:'read',kind:'draft',id}),{status:404});
  w.action('a',{...save,id,revision:1,body:JSON.stringify(ledger)});
  assert.throws(()=>w.action('a',{...save,id,revision:1}),{status:409});
  const restore={kind:'draft',action:'restore',id,revision:2,target:1};
  assert.throws(()=>w.action('b',restore),{status:404});
  const fresh=w.action('a',restore);
  assert.equal(fresh.body,body);assert.equal(fresh.revision,3);
  const data={action:'transform',body:'Report',format:'docx'};
  const word=await w.action('a',data,()=>true);
  assert.equal(Buffer.from(word.base64,'base64').subarray(0,2).toString(),'PK');
  assert.equal(w.action('a',{kind:'draft',action:'read',id}).revision,3);
  assert.equal(w.action('a',{action:'links'}).items.length,0);
  await assert.rejects(w.action('a',data,()=>false),{status:401});
  await assert.rejects(w.action('a',{...data,format:'exe'},()=>true),{status:400});
  await assert.rejects(w.action('a',{...data,body:'x'.repeat(64001)},()=>true),{status:413});
});

test('table, free text and webpage conversion retain references and render active markup inert',async()=>{
  const table='| Product | Value |\n| --- | --- |\n| Widget | =1+2 |';
  assert.deepEqual(readCsv(asSheet(table,false)),[['Product','Value'],['Widget','=1+2']]);
  const text='Text\n'+table+'\nhttps://sources.example/one';
  assert.equal(readCsv(asSheet(text,true)).slice(1).map(r=>r[1]).join('\n'),text);
  assert.deepEqual(readCsv(asSheet('"A","B"\n"x","-1.35"')), [['A','B'],['x','-1.35']]);
  const html=asWeb('<script>alert(1)</script>\n<img src=x>', 'Title </title><img>',true);
  assert.match(html,/dir="rtl"/);assert.doesNotMatch(html,/<script|<img/);
  assert.match(html,/&lt;script&gt;/);
  assert.match(asWeb(table,'Sales',false),/<td dir="auto">=1\+2<\/td>/);
  for(const format of ['docx','pptx','xlsx']){
    const blob=await convert({value:text,title:'Test',format,ar:false,request:(url,payload)=>{
      assert.equal(url,'/api/lord');
      assert.deepEqual(Object.keys(payload).sort(),['action','body','format']);
      assert.match(payload.body,/sources.example/);
      return transformFile(payload,'a');
    }});
    assert.ok(blob.type.startsWith('application/vnd.openxmlformats-officedocument.'));
    assert.equal(await blob.slice(0,2).text(),'PK');
  }
});

test('slides wrap long words without splitting characters and reject excessive decks',()=>{
  const long='a'.repeat(77)+'🌼'+'x'.repeat(1300);
  const deck=asDeck('# Sales\n'+long+'\n# Source\nhttps://example.org','Report');
  const pages=deck.split('\n---\n');
  assert.ok(pages.length>2);
  assert.equal(pages.slice(0,-1).map(p=>p.split('\n').slice(1).join('')).join(''),long);
  assert.ok(pages.every(p=>p.isWellFormed()&&p.length<=900&&p.split('\n').length<=14));
  assert.equal(pages.at(-1),'Source\nhttps://example.org');
  assert.throws(()=>asDeck('Title\n---\n'.repeat(41),'Long'),/too_large/);
});

test('audio checks language, availability and size, and emits a finalized WAV when supported',async t=>{
  const support=await transformSupport();
  const text={format:'wav',language:'en',body:'Your report is ready.'};
  await assert.rejects(transformFile({...text,language:'other'},'a'),{status:400});
  await assert.rejects(transformFile({...text,body:'x'.repeat(1801)},'a'),{status:413});
  if(!support.audio.length)return t.skip('No supported local speech engine installed');
  for(const language of support.audio){
    const result=await transformFile({...text,language,body:language==='ar'?'التقرير جاهز.':text.body},'a');
    const wave=Buffer.from(result.base64,'base64');
    assert.equal(wave.toString('ascii',0,4),'RIFF');
    assert.equal(wave.toString('ascii',8,12),'WAVE');
    assert.equal(wave.readUInt32LE(4)+8,wave.length);
    assert.ok(wave.length>500);
  }
});

test('plain CSV shows a column choice without treating whole prose or malformed rows as a table',()=>{
  const data='البند,القيمة,الوحدة\nالإيراد,800,جنيه\nصافي الربح,٢٤٠,جنيه';
  assert.deepEqual(csvShape(data),{columns:3,rows:3,numeric:true});
  assert.deepEqual(readCsv(asSheet(data,true,true))[2],['صافي الربح','٢٤٠','جنيه']);
  assert.equal(readCsv(asSheet(data,false,false))[2][1],'الإيراد,800,جنيه');
  assert.equal(csvShape('Hello, there\nThank you, friend').numeric,false);
  assert.equal(csvShape('x,y\n1,2\nnotes'),null);
  assert.equal(csvShape('x,y\n"unclosed,0'),null);
  assert.equal(csvShape('"x","y"\n"1","2"'),null);
});

test('table exports show emphasized metrics while preserving code, operators and literal CSV',()=>{
  const report=[
    '| **البند** | **Value** |',
    '| --- | ---: |',
    '| صافي الربح | **240** |',
    '| Week 1 | ROAS **2.50×** · CTR **2.00%** · CPC **0.75** |',
    '| تعذر الحساب | **غير متاح** |',
    '| Literal | `**literal**` and **shown** |',
    '| Power | 2**3**2 |',
    '| Product ID | **0012** |',
    '| Untouched | **unclosed |',
    '| Text | **=1+2** |',
    '| A | \\**literal\\** |',
  ].join('\n');
  assert.deepEqual(readCsv(asSheet(report,true)),[
    ['البند','Value'],['صافي الربح','240'],['Week 1','ROAS 2.50× · CTR 2.00% · CPC 0.75'],
    ['تعذر الحساب','غير متاح'],['Literal','`**literal**` and shown'],['Power','2**3**2'],
    ['Product ID','0012'],['Untouched','**unclosed'],['Text','=1+2'],['A','\\**literal\\**']
  ]);
  assert.match(asWeb(report,'Metrics',true),/<td dir="auto">ROAS 2.50× · CTR 2.00% · CPC 0.75<\/td>/);
  const csv='"Name","Value"\n"Literal","**240**"';
  assert.equal(asSheet(csv,false),csv);
  assert.equal(asSheet('```csv\n'+csv+'\n```',false),csv);
  assert.equal(readCsv(asSheet('Notes\n'+report,false))[5][1],report.split('\n')[3]);
});
