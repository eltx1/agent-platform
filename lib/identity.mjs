// No host paths, raw identity files or unknown fields cross the web boundary.
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&
  Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const role=k=>['platform','coding','marketing','research','data'].includes(k);
const revision=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const line=(s,n)=>typeof s==='string'&&s.length<=n&&s.trim()===s&&
  /^\p{L}[\p{L}\p{M}\p{N} .,'’،-]*$/u.test(s)&&
  !/lord-ai-identity|^(?:not set yet|pick something you like|your signature - pick one that feels right)$|\b(?:sk-[\w-]{16,}|bearer +\S{12,})/iu.test(s);
const fields=d=>d.displayName===''&&d.description===''||
  line(d.displayName,40)&&(d.description===''||line(d.description,120));

export function validIdentityInput(d){
  return role(d?.role)&&(d.action==='identity.get'&&exact(d,['action','role'])||
    d.action==='identity.set'&&exact(d,['action','role','revision','displayName','description'])&&revision(d.revision)&&fields(d));
}

export function projectIdentity(raw,d){
  if(!validIdentityInput(d)||!exact(raw,['role','revision','displayName','description'])||
    raw.role!==d.role||!revision(raw.revision)||!fields(raw)||
    d.action==='identity.set'&&(raw.displayName!==d.displayName||raw.description!==d.description))
    throw Object.assign(Error('unverified'),{status:502,code:'unverified'});
  return {role:raw.role,revision:raw.revision,displayName:raw.displayName,description:raw.description};
}
