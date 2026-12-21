// Optional operator smoke check. The only external requests are public
// ClawHub GETs. Publication and revocation use a disposable in-memory DB.
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {skillLibrary} from '../lib/skill-library.mjs';
const db=new DatabaseSync(':memory:');
db.exec('CREATE TABLE users(id TEXT PRIMARY KEY)');
const operator={id:'fixture-admin'},member={id:'fixture-member'};
const product={admin:u=>u===operator,entitlement:()=>({agent:true})};
const library=skillLibrary(db,{product,engine:{canUse:()=>true}});
const active=()=>true;
async function verify({publisher,slug,version,sha}){
  const name='@'+publisher+'/'+slug+' '+version;
  try{
    const preview=await library.curate(operator,{action:'inspectCandidate',sha},active);
    assert.equal(preview.revision,null);
    assert.equal(preview.active,false);
    const release=await library.curate(operator,{action:'publishCandidate',sha,revision:preview.revision},active);
    assert.equal(release.active,true);
    const {items}=await library.action(member,{action:'catalog'},active);
    const row=items.find(x=>x.sha===sha&&x.publisher===publisher&&x.version===version&&x.slug===slug);
    assert(row);
    const read=()=>library.action(member,{action:'guide',id:row.id},active);
    assert.equal((await read()).body,preview.body);
    library.admin(operator,{action:'unpublish',id:row.id,sha});
    await assert.rejects(read(),/stale/);
    console.log('PASS',name,row.bytes,'bytes');
  }catch(error){
    console.error('FAIL',name,error.code||'verification_failed');
    process.exitCode=1;
  }
}
try{
  const {items}=library.admin(operator,{action:'shortlist'});
  for(let i=0;i<items.length;i+=2)await Promise.all(items.slice(i,i+2).map(verify));
}finally{db.close()}
