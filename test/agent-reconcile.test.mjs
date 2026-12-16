import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileCsv} from '../lib/agent-reconcile.mjs';
import {readCsv} from '../lib/agent-csv.mjs';

const columns={key:'Site',amount:'Revenue'};
const sample='Site,Revenue\none.example,0';

test('synthetic ad reports reconcile duplicate keys, credits and one-sided traffic exactly',()=>{
  const gam='\uFEFFSite,Revenue,Impressions\r\none.example,0.1,5\r\none.example,0.2,7\r\ntwo.example,1.000007,13\r\nthree.example,-0.25,2\r\n';
  const platform='Revenue,Site\n0.3,one.example\n1,two.example\n.01,two.example\n0,four.example';
  const {result,summary}=reconcileCsv(gam,platform,columns);
  assert.deepEqual(summary,{
    key:'Site',amount:'Revenue',leftTotal:'1.050007',rightTotal:'1.31',delta:'0.259993',
    leftRows:4,rightRows:4,keys:4,matched:1,changed:1,leftOnly:1,rightOnly:1,duplicates:2
  });
  assert.deepEqual(readCsv(result),[
    ['key','left_rows','right_rows','left_total','right_total','delta','reason'],
    ['one.example','2','1','0.3','0.3','0','matched'],
    ['two.example','1','2','1.000007','1.01','0.009993','amount_changed'],
    ['three.example','1','0','-0.25','','0.25','left_only'],
    ['four.example','0','1','','0','0','right_only']
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(summary)),summary);
});

test('Arabic digits, grouped amounts, and values beyond JS safe integer precision remain exact',()=>{
  const left=' الموقع , الدخل \nالناشر,٩٬٠٠٧٬١٩٩٬٢٥٤٬٧٤٠٬٩٩٣٫٠٠٠٠٠٠٠٠٠٠٠١\nالناشر,−۲';
  const right='الموقع,الدخل\nالناشر,"9,007,199,254,740,991"\nالناشر,-0.000000000001';
  const {summary}=reconcileCsv(left,right,{key:'الموقع',amount:'الدخل'});
  assert.equal(summary.duplicates,1);
  assert.equal(summary.leftTotal,'9007199254740991.000000000001');
  assert.equal(summary.rightTotal,'9007199254740990.999999999999');
  assert.equal(summary.delta,'-0.000000000002');
});

test('quoted and formula-like keys cannot inject additional CSV fields or spreadsheet expressions',()=>{
  const input='Site,Revenue\n"=SUM(1,2)",-3\n"comma,""quoted""",2\n@site,1\n__proto__,+5\n0007,0\n7,0';
  const {result,summary}=reconcileCsv(input,input,columns);
  assert.equal(summary.matched,6);
  const rows=readCsv(result).slice(1);
  assert.deepEqual(rows.map(row=>row[0]),["'=SUM(1,2)",'comma,"quoted"',"'@site",'__proto__','0007','7']);
  assert.equal(rows[0][3],'-3');
});

test('malformed inputs, ambiguous selections and unsupported money fail without partial results',()=>{
  for(const csv of ['','Site,Revenue','Site,Revenue\nx,2,3','Site,Revenue\n"broken,3','Site,Revenue\nx,\0']){
    assert.throws(()=>reconcileCsv(sample,csv,columns),{code:'invalid_csv',status:400});
  }
  for(const opts of [undefined,{key:'Site',amount:' Site '},{key:5,amount:'Revenue'},{key:'Site',amount:'Missing'}]){
    assert.throws(()=>reconcileCsv(sample,sample,opts),{code:'invalid_columns',status:400});
  }
  for(const columnsText of ['Site,Revenue, revenue ','Site,Site,Revenue','Domain,Revenue,Date']){
    assert.throws(()=>reconcileCsv(columnsText+'\nx,0,1',sample,columns),{code:'invalid_columns'});
  }
  for(const amount of ['','+','-','1e4','NaN','Infinity','12%','1.2.3','1,23','1.1234567890123','=1+5']){
    assert.throws(()=>reconcileCsv('Site,Revenue\nx,"'+amount+'"',sample,columns),{code:'invalid_amount',status:400});
  }
  assert.throws(()=>reconcileCsv(sample,'Site,Revenue\n ,1',columns),{code:'invalid_key',status:400});
});

test('file size is measured in UTF-8 bytes and oversized reports are rejected',()=>{
  const huge='Site,Revenue\n'+'ع'.repeat(12000)+',0';
  const many='Site,Revenue\n'+Array.from({length:2000},(_,i)=>i+',0').join('\n');
  for(const csv of [huge,many])assert.throws(()=>reconcileCsv(csv,sample,columns),{code:'csv_limit',status:413});
});
