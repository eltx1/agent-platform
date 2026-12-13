import test from 'node:test';
import assert from 'node:assert/strict';
import {renderSitePage,siteSourceZip} from '../lib/agent-site-artifact.mjs';

const job={language:'ar',theme:'ink',brand:'لورْد',title:'صفحة آمنة',summary:'<img src=x onerror="alert(1)">',button:'التفاصيل',sections:[{title:'الفكرة',body:'عربي & English'}]};

test('site artifact renders accessible RTL HTML without executing generated markup',()=>{
  const html=renderSitePage(JSON.stringify(job));
  assert.match(html,/<html lang="ar" dir="rtl">/);
  assert.match(html,/<a href="#details">التفاصيل<\/a>/);
  assert.match(html,/<section id="details"/);
  assert.match(html,/&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.doesNotMatch(html,/<img\b|<script\b/);
  assert.match(html,/default-src 'none'/);
  assert.throws(()=>renderSitePage(JSON.stringify({...job,theme:'__proto__'})));
  assert.throws(()=>renderSitePage(JSON.stringify({...job,sections:[]})));
  assert.throws(()=>renderSitePage(JSON.stringify({...job,brand:'a'.repeat(71)})));
});

test('ZIP contains a single index.html and valid byte offsets',()=>{
  const html=renderSitePage(JSON.stringify(job));
  const zip=siteSourceZip(html);
  const size=zip.readUInt32LE(22);
  const nameLength=zip.readUInt16LE(26);
  assert.equal(zip.readUInt32LE(0),0x04034b50);
  assert.equal(zip.subarray(30,30+nameLength).toString(),'index.html');
  assert.equal(zip.subarray(30+nameLength,30+nameLength+size).toString(),html);
  const e=zip.length-22;
  assert.equal(zip.readUInt32LE(e),0x06054b50);
  assert.equal(zip.readUInt16LE(e+10),1);
  const c=zip.readUInt32LE(e+16);
  assert.equal(zip.readUInt32LE(c),0x02014b50);
  assert.equal(zip.readUInt32LE(c+16),zip.readUInt32LE(14));
});
