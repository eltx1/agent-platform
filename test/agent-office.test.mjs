import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32,inflateRawSync} from 'node:zlib';
import {asDocx,asXlsx} from '../lib/agent-office.mjs';

// Inspect each central directory pointer independently of the writer.
function parts(zip) {
  const end=zip.length-22;
  assert.equal(zip.readUInt32LE(end),0x06054b50);
  let pos=zip.readUInt32LE(end+16);
  assert.equal(pos+zip.readUInt32LE(end+12),end);
  const files={};
  for(let i=0;i<zip.readUInt16LE(end+10);i++){
    assert.equal(zip.readUInt32LE(pos),0x02014b50);
    const local=zip.readUInt32LE(pos+42);
    assert.equal(zip.readUInt32LE(local),0x04034b50);
    assert.equal(zip.readUInt16LE(local+8),8);
    const length=zip.readUInt16LE(pos+28);
    const name=zip.subarray(pos+46,pos+46+length).toString();
    const start=local+30+length;
    assert.equal(zip.subarray(local+30,start).toString(),name);
    const raw=inflateRawSync(zip.subarray(start,start+zip.readUInt32LE(pos+20)));
    assert.equal(raw.length,zip.readUInt32LE(pos+24));
    assert.equal(crc32(raw),zip.readUInt32LE(pos+16));
    const xml=raw.toString();
    assert.match(xml,/^<\?xml version="1.0" encoding="UTF-8"/);
    assert.doesNotMatch(xml,/<!DOCTYPE|TargetMode="External"|[\x00-\x08\x0b\x0c\x0e-\x1f]/);
    const stack=[];
    for(const [tag,close,element] of xml.matchAll(/<(\/?)([\w:.]+)[^>]*>/g)){
      if(close)assert.equal(stack.pop(),element);
      else if(!tag.endsWith('/>'))stack.push(element);
    }
    assert.deepEqual(stack,[]);
    files[name]=xml;
    pos+=46+length;
  }
  assert.equal(pos,end);
  assert.match(files['_rels/.rels'],/officeDocument/);
  for(const file of Object.keys(files).filter(name=>name.endsWith('.xml')&&!name.startsWith('['))){
    assert.ok(files['[Content_Types].xml'].includes(`PartName="/${file}"`));
  }
  return files;
}

test('Word encodes editable RTL headings, bullets, code and untrusted text',()=>{
  const files=parts(asDocx('# مهمات الأسبوع\r\n## Priorities\n- **اختبار** ١\n1. Send <w:fldSimple/> & ✨\n```text\n\t# Example\n```'));
  const doc=files['word/document.xml'];
  assert.match(doc,/<w:pStyle w:val="Heading1"\/><w:bidi\/>/);
  assert.match(doc,/<w:pStyle w:val="Heading2"\/><\/w:pPr>/);
  assert.match(doc,/<w:numPr>.*<w:numId w:val="1"\/>/);
  assert.match(doc,/<w:b\/><w:bCs\/>.*>اختبار<\/w:t>/);
  assert.match(files['word/numbering.xml'],/<w:numFmt w:val="bullet"/);
  assert.match(files['word/styles.xml'],/w:styleId="Heading1"/);
  assert.match(doc,/1\. Send &lt;w:fldSimple\/&gt; &amp; ✨/);
  assert.match(doc,/w:val="Code".*<w:tab\/>.*# Example/);
});

test('Excel preserves identifiers, real numeric cells and literal strings in a filtered RTL sheet',()=>{
  const data=[['الموقع','Revenue','المعرف','التفاصيل'],['0012','-17.25','1234567890123456','=SUM(B2:B5)'],
    ['</t><f>99</f>','0','1.00000000000000001','\x01Hello\n & العربية']];
  const files=parts(asXlsx(data));
  const sheet=files['xl/worksheets/sheet1.xml'];
  assert.match(sheet,/rightToLeft="1".*topLeftCell="A2".*state="frozen"/);
  assert.match(sheet,/<autoFilter ref="A1:D3"/);
  assert.match(sheet,/<c r="A1" s="1" t="inlineStr"/);
  assert.match(sheet,/<c r="A2" s="0" t="inlineStr"><is><t xml:space="preserve">0012<\/t>/);
  assert.match(sheet,/<c r="B2" s="2"><v>-17.25<\/v>/);
  assert.match(sheet,/<c r="B3" s="3"><v>0<\/v>/);
  assert.match(sheet,/1234567890123456<\/t>/);
  assert.match(sheet,/1\.00000000000000001<\/t>/);
  assert.match(sheet,/=SUM\(B2:B5\)<\/t>/);
  assert.doesNotMatch(sheet,/<f[ >]/);
  assert.match(sheet,/&lt;f&gt;99&lt;\/f&gt;/);
  assert.match(sheet,/Hello\n &amp; العربية/);
  const wide=Array.from({length:28},(_,i)=>'Col'+i);
  assert.match(parts(asXlsx([wide,wide]))['xl/worksheets/sheet1.xml'],/ref="A1:AB2"/);
});

test('Office rejects malformed and excessive inputs before building unbounded archives',()=>{
  for(const text of [null,123,'\n\t'])assert.throws(()=>asDocx(text),{status:400});
  assert.throws(()=>asDocx('x'.repeat(64001)),{status:413});
  for(const rows of [[],[['one']], [['','b'],['x','1']], [['a'],[1]], [['a'],['b','c']], [['a'],Array(1)]]){
    assert.throws(()=>asXlsx(rows),{status:400});
  }
  assert.throws(()=>asXlsx([['a'],['a'.repeat(32768)]]),{status:413});
  assert.throws(()=>asXlsx([Array(16385),[]]),{status:413});
  assert.throws(()=>asXlsx(Array(32001).fill(['a','b'])),{status:413});
  assert.throws(()=>asXlsx(Array(5).fill(['a'.repeat(30000)])),{status:413});
});

test('Word keeps mixed text around editable, RTL tables with safe, styled cells and repeating headers',()=>{
  const source=['Introduction','| الصنف | القيمة |','| :--- | ---: |','| - خصم | **240** |','| <w:fldSimple/> | =1+2 |',
    'Notes','| Case | Sales |','| --- | --- |','| `base` | `800` |','| Upside | |','Conclusion'].join('\r\n');
  const doc=parts(asDocx(source))['word/document.xml'];
  assert.equal(doc.match(/<w:tbl>/g).length,2);
  assert.equal(doc.match(/<w:tc>/g).length,12);
  assert.equal(doc.match(/<w:bidiVisual\/>/g).length,1);
  assert.equal(doc.match(/<w:tblHeader\/>/g).length,2);
  assert.match(doc,/Introduction.*<w:tbl>.*- خصم.*<w:b\/><w:bCs\/>.*>240<.*&lt;w:fldSimple\/&gt;.*=1\+2.*<\/w:tbl>.*Notes.*<w:tbl>.*base.*800.*<\/w:tbl>.*Conclusion/s);
  assert.doesNotMatch(doc,/<w:fldSimple|<w:numPr|\*\*240|---:/);
});
test('Word retains malformed rows, literal pipes, source samples and oversized groups as text',()=>{
  const table='| A | B |\n| --- | --- |\n| a | b |';
  for(const text of [table+'\n| incomplete',table+'\n|x|',table.replace(' a ',' a\\|b '),table.replace(' a ',' `a|b` '),
    '```markdown\n'+table+'\n```',table+'\n|z|q|'.repeat(299)]){
    const doc=parts(asDocx(text))['word/document.xml'];
    assert.doesNotMatch(doc,/<w:tbl>/);
    assert.match(doc,/\| A \| B \|/);
  }
});
