import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from '../public/lord-apps.js';
import {metrics,mergeTables,imagePDF,attachment} from '../public/app-lab.js';
import {readCsv} from '../public/agent-csv.js';

test('twelve distinct applications have bilingual descriptions and filters',()=>{
  assert.deepEqual(catalog.map(r=>r[0]),['Research','Developer','Excel','Designer','Writer','Slides','PDF','Marketing','Video','Business','Browser','Translator']);
  assert.ok(catalog.every(([,id,category,en,ar])=>id&&category&&en&&ar));
});
test('multiple CSV inputs align by header, preserve multiline notes and neutralize formula cells',()=>{
  const merged=mergeTables(['A,B\nX,-2.50','B,A\n"multi\nline",=SUM(B1)']);
  assert.deepEqual(readCsv(merged.text),[['A','B'],['X','-2.50'],["'=SUM(B1)",'multi\nline']]);
  for(const bad of ['A,A\n1,2','A,C\n1,3','A,B\n1,2,3']){
    assert.throws(()=>mergeTables(['A,B\n1,2',bad]));
  }
  assert.throws(()=>attachment('large.txt','أ'.repeat(12500)),/document_long/);
});
test('campaign and operating metrics distinguish missing values and zero denominators',()=>{
  assert.deepEqual(metrics('Marketing',['100','250','5000','200']),{ROAS:'2.50',CTR:'4.00%',CPC:'0.50',CPM:'20.00'});
  assert.equal(metrics('Marketing',['0','10','0','0']).ROAS,'—');
  assert.equal(metrics('Business',['10','12','4']).breakEvenSales,'—');
  assert.deepEqual(metrics('Business',['500','300','50']),{contribution:'200.00',operatingResult:'150.00',margin:'30.00%',breakEvenSales:'125.00'});
  for(const invalid of [['15','','2'],['-10','5','1'],['1e3','3','0']])assert.throws(()=>metrics('Business',invalid));
  assert.equal(metrics('Marketing',['','','','']),null);
});
test('PDF xrefs reference each object even across binary image stream boundaries',async()=>{
  const fixture={width:4,height:5,w:10,h:12,jpeg:Uint8Array.of(255,216,13,0,255,217)};
  const pdf=Buffer.from(await imagePDF([fixture,fixture]).arrayBuffer()).toString('latin1');
  const offset=Number(pdf.split('startxref\n')[1].split('\n')[0]);
  const lines=pdf.slice(offset).split('\n');
  assert.equal(lines[0],'xref');
  for(let i=1;i<=8;i++)assert.ok(pdf.slice(Number(lines[i+2].slice(0,10))).startsWith(i+' 0 obj'));
  assert.throws(()=>imagePDF([]));
});
