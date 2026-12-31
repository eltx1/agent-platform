import test from 'node:test';
import assert from 'node:assert/strict';
import {privateAttachment,privatePreview,redactDocument} from '../public/private-documents.js';
import {readCsv} from '../public/agent-csv.js';

test('a local object cannot be serialized, only the masked projection has a transport shape',async()=>{
  const name='client-list-SECRET.txt',file=await privateAttachment(new File([
    name+'\nMona: client@example.org, +٢٠١٢٣٤٥٦٧٨٩٠\napi_key="abcdefg"\nPublic amount 35.70'
  ],name));
  assert.throws(()=>JSON.stringify({file}),/private_file/);
  assert.deepEqual({...file},{name:'private.txt'});
  assert.deepEqual(structuredClone(file),{name:'private.txt'});
  const input={files:[file],title:'Mona review '+name};
  const safe=privatePreview(input,'Mona');
  assert.deepEqual(Object.keys(safe.file),['name','content']);
  assert.equal(safe.file.name,'private.txt');
  assert.match(safe.file.content,/35.70/);
  assert.doesNotMatch(JSON.stringify(safe),/SECRET|Mona|client@|٢٠١٢٣٤|abcdefg/);
  const changed=privatePreview(input,'Mona',{title:'masked',content:'Mona says new@example.org '+name});
  assert.doesNotMatch(JSON.stringify(changed),/Mona|@|SECRET/);
  assert.throws(()=>privatePreview({files:[{...file}],title:'a'}),/private_file/);
  assert.throws(()=>privatePreview({...input,files:[]}),/private_file/);
  assert.throws(()=>privatePreview(input,'',{content:'س'.repeat(12001)}),/document_long/);
  assert.equal(redactDocument('Bearer tokenvalue').text,'████');
  assert.doesNotMatch(privatePreview(input,'MONA',{title:name.toUpperCase()+' mona'}).title,/secret|mona/i);
  assert.equal(redactDocument('password="two words, more", public').text,'████, public');
  assert.equal(redactDocument('A[b]+B \\test','A[b]+B\n\\test').text,'████ ████');
});

test('image-only attachments never decode pixels or request vision and never expose the original name',async()=>{
  let read=false;
  const image=await privateAttachment({name:'secret-photo.jpg',size:555,arrayBuffer:()=>{read=true;throw Error('read')}});
  assert.equal(read,false);
  const input={files:[image],title:'Read secret-photo.jpg'};
  assert.equal(privatePreview(input).file.content,'');
  assert.equal(privatePreview(input,'',{content:'Test 01012345678'}).file.content,'Test ████');
  assert.doesNotMatch(JSON.stringify(privatePreview(input)),/secret|images/);
  await assert.rejects(privateAttachment(new File(['!'],'photo.gif')),/invalid_file/);
});

test('private CSV comparisons preserve exact repeated-key grouping and send only aliases and checked amounts',async()=>{
  const files=await Promise.all([
    new File(['name,amount,personal\nAbc,1.25,hidden@example.net\nDef,3,confidential\nAbc,2,other'],'secret1.csv'),
    new File(['amount,name\n5,Def\n7,Ghi\n4,Abc'],'secret2.csv')
  ].map(f=>privateAttachment(f)));
  const input={files,title:'Compare secret1.csv and secret2.csv',columns:{key:'name',amount:'amount'}};
  const data=privatePreview(input);
  assert.deepEqual(readCsv(data.left.content),[['private_id','amount'],['R1','1.25'],['R2','3'],['R1','2']]);
  assert.deepEqual(readCsv(data.right.content),[['private_id','amount'],['R2','5'],['R3','7'],['R1','4']]);
  assert.doesNotMatch(JSON.stringify(data),/secret|Abc|Def|Ghi|hidden|confidential|other|personal/);
  assert.throws(()=>privatePreview(input,'1.25'),/private_amount/);
  assert.throws(()=>privatePreview({...input,columns:{key:'missing',amount:'amount'}}),/invalid_columns/);
  const bad=await privateAttachment(new File(['amount,name\n=SUM(F2),Abc'],'bad.csv'));
  assert.throws(()=>privatePreview({...input,files:[files[0],bad]}),/private_amount/);
});
