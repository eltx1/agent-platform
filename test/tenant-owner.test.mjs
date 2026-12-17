import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {pilotOwner} from '../infra/tenant/pilot/owner.mjs';

test('the live pilot denies demo inference, wildcard enrollment and other owner IDs',t=>{
  const id=randomUUID(),dir=mkdtempSync(join(tmpdir(),'pilot-owner-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'mode'),'fixture');
  assert.throws(()=>pilotOwner(dir,id),/model bridge/);
  writeFileSync(join(dir,'mode'),'socket');
  for(const bad of [undefined,'*','foo',id+','+randomUUID()])assert.throws(()=>pilotOwner(dir,bad),/owner UUID/);
  const allowed=pilotOwner(dir,id);
  assert.ok(allowed(id));
  assert.equal(allowed(randomUUID()),false);
  assert.equal(allowed(undefined),false);
});
