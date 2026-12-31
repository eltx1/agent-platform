import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomBytes,randomUUID} from 'node:crypto';
import {readCsv} from '../public/agent-csv.js';
import {privateDocuments,reconcileInvoices,redactDocument,invoiceCSV,invoiceFromText} from '../public/private-documents.js';
import {contentKit,mediaTimeline} from '../public/creator-studio.js';
import {businessSource,dataTemplate} from '../public/business-builder.js';
import {appMatches,localApps} from '../public/lord-apps.js';

const bills='invoice_id,currency,total\n',receipts='payment_id,invoice_id,currency,paid,status\n';
test('Arabic digits and headers reconcile multiple receipts exactly, isolating currencies, unverified and unmatched payments',()=>{
  const a='\uFEFFرقم الفاتورة,العملة,الإجمالي\r\n٠٠١,EGP,١٬٢٣٤٫٥٦\r\n001,USD,2.30\r\n1,EGP,0.10';
  const b='رقم الدفعة,رقم الفاتورة,العملة,المدفوع,الحالة\nR1,001,EGP,1234.55,مؤكد\nR2,001,EGP,0.01,مدفوع\nR3,001,USD,3.40,paid\nR4,1,EGP,100,pending\nR5,001,EUR,1234.56,verified';
  const r=reconcileInvoices(a,b);
  assert.deepEqual(r.rows.map(x=>x.state),['match','over','short']);
  assert.deepEqual(r.issues.map(x=>x.state),['pending','unmatched']);
  assert.deepEqual(r.totals,[{currency:'EGP',total:'1234.66',paid:'1234.56',short:'0.10',over:'0.00'},
    {currency:'USD',total:'2.30',paid:'3.40',short:'0.00',over:'1.10'}]);
  assert.deepEqual(r.rows[0].evidence.map(p=>p.row),[2,3]);
  assert.equal(r.rows[2].paid,'0.00');
  assert.equal(r.rows[2].evidence[0].included,false);
  assert.equal(r.rows[0].invoice,'001');
  assert.equal(readCsv(invoiceCSV(r)).find(x=>x[6]==='over')[5],'-1.10');
});
test('duplicate invoices, reused receipts and unknown statuses never inflate trusted totals',()=>{
  const r=reconcileInvoices(bills+'A,EGP,2\nA,EGP,2\nB,EGP,5\nC,EGP,4\nD,EGP,9\nE,EGP,10',
    receipts+'P1,A,EGP,2,paid\nP2,B,EGP,1,paid\nP2,C,EGP,2,paid\nP3,D,EGP,2,maybe\nP4,E,EGP,4.22,paid');
  assert.equal(r.excluded,5);
  assert.deepEqual(r.rows.map(x=>x.state),['duplicateInvoice','duplicateInvoice','review','review','review','short']);
  assert.deepEqual(r.issues.map(x=>x.state),['review','duplicatePayment','duplicatePayment','unknown']);
  assert.equal(r.totals[0].paid,'4.22');
  assert.equal(r.totals[0].short,'5.78');
  assert.equal(r.rows[3].paid,'');
});
test('invalid and ambiguous files block calculation or mark every rejected record',()=>{
  const a=bills+'A,EGP,5',b=receipts+'P1,A,EGP,5,paid';
  for(const s of [bills+'A,EGP','invoice_id,currency,total,total\nA,EGP,5,6','invoice,invoice_id,currency,total\nA,A,EGP,2',
    'invoice_id,currency\nA,USD'])assert.throws(()=>reconcileInvoices(s,b));
  const r=reconcileInvoices(a,receipts+'=SUM(A),A,EGP,1.112,paid\nP2,A,EGP,-2,paid');
  assert.equal(r.excluded,1);assert.equal(r.issues.length,2);
  assert.equal(r.totals.length,0);
  assert.doesNotMatch(invoiceCSV(r),/SUM/);
  assert.equal(reconcileInvoices('invoice;currency;total\nA;egp;5',b).rows[0].state,'match');
  assert.equal(reconcileInvoices(bills+'A,EGP,99999999999999.98',b).rows[0].remaining,'99999999999994.98');
});
test('document mode requires one unambiguous labelled total and links to input lines',()=>{
  const single=invoiceFromText('[Page 1]\nرقم الفاتورة: 001\nالعملة: EGP\nالإجمالي: ١٠٠٫٥٠');
  assert.deepEqual(single.lines,[2,3,4]);
  assert.equal(reconcileInvoices(single.text,receipts+'R,001,EGP,100.50,verified').rows[0].state,'match');
  assert.throws(()=>invoiceFromText('invoice: 1\ncurrency: EGP\nTotal: 5\nTotal: 6'));
  assert.throws(()=>invoiceFromText('invoice: 1\ncurrency: EGP\nBalance: 7'));
});
test('private redaction is local, preserves surrounding facts and masks Arabic numbers, emails and literal phrases',()=>{
  const r=redactDocument('أحمد* · hello@site.test\n+٢٠١٢ ٣٤٥٦ ٧٨٩٠\nTotal EGP 52','أحمد*');
  assert.equal(r.count,3);assert.equal(r.text,'████ · ████\n████\nTotal EGP 52');
  assert.equal(localApps.find(row=>appMatches(row,'خصوصية'))[1],privateDocuments);
  assert.equal(localApps.filter(row=>appMatches(row,'inventory')).length,1);
  assert.equal(redactDocument('A test@example.org B','A test@example.org\ntest@example.org B').text,'████');
  assert.equal(redactDocument('الرقم 01001234567','الرقم 01001234567').text,'████');
  assert.equal(redactDocument('ABABA','ABA').text,'████');
  assert.throws(()=>redactDocument('x'.repeat(24001)));
});
test('creator kit applies identity and language-safe constraints without storing the script',()=>{
  const kit={brand:'Lotus',theme:'1',cta:'More tomorrow',blocked:'مُفاجأة, sale'};
  const result=contentKit(kit,'Hook','Line 1\nLine 2','9');
  assert.equal(result.caption,'Hook\nLine 1\nLine 2\nMore tomorrow');
  assert.equal(result.subtitles.timeline.length,4);
  assert.equal(result.subtitles.timeline.at(-1).end,9000);
  assert.throws(()=>contentKit(kit,'مفاجاه','Text','3'),/brand/);
  assert.throws(()=>contentKit(kit,'Sale','Text','4'),/brand/);
  assert.throws(()=>contentKit({...kit,theme:'8'},'Hello','Text','5'));
});

async function runProject(t,options){
  const temp=await mkdtemp(join(tmpdir(),'lord-inventory-'));
  const path=join(temp,'inventory.mjs');
  let child;
  const stop=async()=>{
    if(child&&child.exitCode===null&&child.signalCode===null){
      const ended=once(child,'exit');child.kill();await ended;
    }
  };
  t.after(async()=>{await stop();await rm(temp,{recursive:true,force:true})});
  await writeFile(path,businessSource(options));
  async function start(){
    child=spawn(process.execPath,[path],{cwd:temp,stdio:['ignore','pipe','pipe']});
    let log='';
    for await(const chunk of child.stdout){
      log+=chunk;
      if(log.trim().split('\n').length===4)break;
    }
    const [url,...pairs]=log.trim().split('\n');
    assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
    return {url,keys:Object.fromEntries(pairs.map(p=>p.split(' ')))};
  }
  let {url,keys}=await start();
  const post=(action,user,data={},origin=url)=>fetch(url+'/'+action,{method:'POST',redirect:'manual',
    headers:{Origin:origin,Cookie:user.cookie||''},body:new URLSearchParams({nonce:randomBytes(24).toString('hex'),csrf:user.csrf||'',...data})});
  async function login(role){
    const r=await post('login',{},{code:keys[role]});assert.equal(r.status,303);
    const cookie=r.headers.get('set-cookie').split(';')[0];
    const page=await (await fetch(url,{headers:{Cookie:cookie}})).text();
    assert.match(page,/&lt;script&gt;/);assert.doesNotMatch(page,/<script>/);
    return {cookie,csrf:page.match(/name="csrf" value="(\w+)"/)[1]};
  }
  const backup=who=>fetch(url+'/backup',{headers:{Cookie:who.cookie}});
  async function restart(){
    const old=keys.owner;await stop();
    ({url,keys}=await start());
    assert.notEqual(keys.owner,old);
  }
  return {backup,login,post,restart,url};
}

test('exported business project uses persistent SQLite, role checks and atomic stock operations',async t=>{
  const options={language:'ar',currency:'EGP',title:'<script>alert(1)</script>',id:randomUUID()};
  for(const invalid of [{currency:'$.1'},{title:'\n'},{language:'fr'},{id:'../../outside'}])
    assert.throws(()=>businessSource({...options,...invalid}));
  const {login,post,backup,restart}=await runProject(t,options);
  const owner=await login('owner'),cashier=await login('cashier'),viewer=await login('viewer');
  const order={sku:'001',qty:1},item={...order,label:'Tea',price:'10.20',qty:3};
  assert.equal((await post('add',cashier,item)).status,403);
  assert.equal((await post('add',owner,item,'http://not-this-origin.test')).status,403);
  assert.equal((await post('add',owner,item)).status,303);
  assert.equal((await post('sell',viewer,order)).status,403);
  assert.equal((await post('sell',cashier,{...order,qty:4})).status,409);
  const nonce=randomBytes(24).toString('hex');
  assert.equal((await post('sell',cashier,{...order,nonce})).status,303);
  assert.equal((await post('sell',cashier,{...order,nonce})).status,409);
  assert.equal((await backup(cashier)).status,403);
  const first=await (await backup(owner)).json();
  assert.equal(first.products[0].stock,2);
  assert.equal(first.products[0].price,1020);
  assert.equal(first.moves.length,2);
  const refund={sale:first.moves[0].id,qty:1};
  assert.equal((await post('return',cashier,refund)).status,403);
  assert.equal((await post('return',owner,refund)).status,303);
  assert.equal((await post('return',owner,refund)).status,409);
  await restart();
  assert.equal((await backup(owner)).status,403);
  const next=await (await backup(await login('owner'))).json();
  assert.equal(next.products[0].stock,3);
  assert.equal(next.moves.length,3);
});

test('local timeline divides remaining milliseconds and rejects overlapping or incomplete schedules',()=>{
  const layout=mediaTimeline([{duration:'',offset:'1.3'},{duration:'1.25'},{duration:''}],5);
  assert.deepEqual(layout,[{start:0,end:1875,offset:1300},{start:1875,end:3125,offset:0},{start:3125,end:5000,offset:0}]);
  for(const cues of [[{duration:'1'}],[{duration:'0.1'},{duration:''}],[{duration:'',offset:'-1'}],Array(9).fill({duration:''})])
    assert.throws(()=>mediaTimeline(cues,4),/timeline/);
});

const config=template=>({language:'en',title:'<script>alert(1)</script>',id:randomUUID(),template});
test('configurable schema permits only supported controls and unambiguous names and options',()=>{
  const options=config('custom'),[field]=dataTemplate('custom','en');
  for(const fields of [[field,field],[{...field,type:'file'}],[{...field,required:false}],
    [{...field,type:'select',choices:['red','RED']}],[]])assert.throws(()=>businessSource({...options,fields}),/schema/);
  assert.throws(()=>businessSource(config('missing')),/schema/);
  assert.throws(()=>businessSource({...options,permissions:'owner'}),/schema/);
});

test('booking database enforces role, calendar, uniqueness, audit and stale edits across restart',async t=>{
  const {post,backup,login,restart,url}=await runProject(t,config('appointments'));
  const staff=await login('editor'),owner=await login('owner'),viewer=await login('viewer');
  const item={c0:'<b>أحمد</b>',c1:'01001234567',c2:'2027-03-26T10:00',c3:'consult',c4:''};
  assert.equal((await post('new',viewer,item)).status,403);
  assert.equal((await post('new',owner,{...item,c2:'2027-02-29T10:00'})).status,409);
  assert.equal((await post('new',staff,item)).status,303);
  assert.equal((await post('new',staff,{...item,c0:'Other'})).status,409);
  const html=await (await fetch(url+'/?q=consult',{headers:{Cookie:viewer.cookie}})).text();
  assert.match(html,/&lt;b&gt;أحمد&lt;\/b&gt;/);assert.doesNotMatch(html,/action="\/edit"/);
  const change={...item,c0:'Client',entry:1,base:1};
  assert.equal((await post('edit',staff,change)).status,303);
  assert.equal((await post('edit',owner,{...change,c3:'Lost update'})).status,409);
  assert.equal((await post('archive',staff,{entry:1,base:2})).status,403);
  assert.equal((await post('archive',owner,{entry:1,base:2})).status,303);
  assert.equal((await post('new',staff,item)).status,303);
  assert.equal((await post('restore',owner,{entry:1,base:3})).status,409);
  assert.equal((await post('archive',owner,{entry:2,base:1})).status,303);
  assert.equal((await post('restore',owner,{entry:1,base:3})).status,303);
  assert.equal((await backup(staff)).status,403);
  await restart();
  const rows=await (await backup(await login('owner'))).json();
  assert.equal(rows.entries[0].rev,4);
  assert.equal(rows.entries[0].payload[0],'Client');
  assert.equal(rows.entries[0].archived,0);
  assert.equal(rows.changes.length,6);
  assert(!JSON.stringify(rows).includes('nonce'));
});
test('task list limits choices and create-only users cannot overwrite existing rows',async t=>{
  const {post,login}=await runProject(t,{...config('tasks'),permissions:'submit'});
  const staff=await login('editor'),owner=await login('owner');
  const row={c0:'Issue',c1:'Mona',c2:'2027-01-01',c3:'New',nonce:randomBytes(24).toString('hex')};
  assert.equal((await post('new',staff,{...row,c3:'Unknown'})).status,409);
  assert.equal((await post('new',staff,row)).status,303);
  assert.equal((await post('new',staff,row)).status,409);
  const change={...row,c3:'Done',entry:1,base:1,nonce:randomBytes(24).toString('hex')};
  assert.equal((await post('edit',staff,change)).status,403);
  assert.equal((await post('edit',owner,change)).status,303);
});
test('CRM and custom fields execute normalized uniqueness independently of the browser',async t=>{
  for(const template of ['leads','custom']){
    const options=config(template);
    if(template==='custom')options.fields=[{type:'number',label:'Total',required:true,unique:true}];
    const {post,login}=await runProject(t,options),staff=await login('editor');
    const item=template==='custom'?{c0:'-10.20'}:{c0:'Customer',c1:'A@example.org',c2:'',c3:'New',c4:''};
    assert.equal((await post('new',staff,item)).status,303);
    const duplicate=template==='custom'?{c0:'-10.200'}:{...item,c1:'a@example.org'};
    assert.equal((await post('new',staff,duplicate)).status,409);
  }
});
