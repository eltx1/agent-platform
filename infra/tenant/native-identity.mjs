// Strict, independent validation on the broker side of the private bridge.
const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&
  Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const role=k=>['platform','coding','marketing','research','data'].includes(k);
const revision=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const line=(s,n)=>typeof s==='string'&&s.length<=n&&s.trim()===s&&
  /^\p{L}[\p{L}\p{M}\p{N} .,'’،-]*$/u.test(s)&&
  !/lord-ai-identity|^(?:not set yet|pick something you like|your signature - pick one that feels right)$|\b(?:sk-[\w-]{16,}|bearer +\S{12,})/iu.test(s);
const fields=d=>d.displayName===''&&d.description===''||
  line(d.displayName,40)&&(d.description===''||line(d.description,120));

export function validIdentity(job){
  const read=job?.action==='identity.get';
  return (read||job?.action==='identity.set')&&
    exact(job,read?['workspaceId','action','role']:['workspaceId','action','role','revision','displayName','description'])&&
    typeof job.workspaceId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId)&&
    role(job.role)&&(read||revision(job.revision)&&fields(job));
}

export function cleanIdentity(value){
  if(exact(value,['error'])&&['conflict','unverified'].includes(value.error))return {error:value.error};
  if(!exact(value,['role','revision','displayName','description'])||!role(value.role)||!revision(value.revision)||!fields(value))
    throw Error('Unverified agent identity');
  const {role:id,revision:version,displayName,description}=value;
  return {role:id,revision:version,displayName,description};
}

// OpenClaw 2026.12.6 reads the last non-placeholder Name and Theme fields.
// An appended block permits reset without disclosing or rewriting other values.
// The sole writable file is fixed here and separately enforced at the RPC gate.
export async function identity(job,rpc){
  const {createHash}=await import('node:crypto');
  const sha=s=>createHash('sha256').update(s).digest('hex');
  const failed={error:'unverified'},conflict={error:'conflict'};
  const role=job?.role,write=job?.action==='identity.set';
  const line=(s,n)=>typeof s==='string'&&s.length<=n&&s.trim()===s&&
    /^\p{L}[\p{L}\p{M}\p{N} .,'’،-]*$/u.test(s)&&
    !/lord-ai-identity|^(?:not set yet|pick something you like|your signature - pick one that feels right)$|\b(?:sk-[\w-]{16,}|bearer +\S{12,})/iu.test(s);
  const valid=(n,d)=>n===''&&d===''||line(n,40)&&(d===''||line(d,120));
  if(!['platform','coding','marketing','research','data'].includes(role)||
      typeof job.workspaceId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId)||
      Object.keys(job).length!==(write?6:3)||(!write&&job.action!=='identity.get')||
      write&&(!valid(job.displayName,job.description)||typeof job.revision!=='string'||!/^[a-f0-9]{64}$/.test(job.revision)))return failed;
  const workspace='/home/node/.openclaw/workspace'+(role==='platform'?'':'-'+role);
  const name='IDENTITY.md',target={agentId:role,name},max=16384;
  const tag='LORD-AI-IDENTITY',begin='<!-- '+tag+' v1 '+role+' ',end='<!-- '+tag+' end -->';
  function render(n,d,nl,gap){
    const digest=sha(JSON.stringify([tag,1,job.workspaceId,role,gap,n,d]));
    return [begin+digest+' -->','- Name: '+n,...(d?['- Theme: '+d]:[]),end].join(nl);
  }
  function inspect(data){
    const f=data?.file;
    if(data?.workspace!==workspace||data.agentId!==role||f?.name!==name||f.path!==workspace+'/'+name)return;
    const {missing}=f,text=missing?'':f.content;
    if(missing===true){
      if(f.expectedAbsent!==true||f.content!==undefined||f.hash!==undefined)return;
    }else if(missing!==false||typeof text!=='string'||!text.isWellFormed()||/[\0\ufffd]/u.test(text)||
      Buffer.byteLength(text)>max||f.size!==Buffer.byteLength(text)||f.hash!==sha(text))return;
    let prefix=text,suffix='',displayName='',description='',nl=text.includes('\r\n')?'\r\n':'\n';
    let gap=text&&!text.endsWith('\n')?nl:'';
    if(text.toUpperCase().includes(tag)){
      if(text.toUpperCase().split(tag).length!==3)return;
      const start=text.indexOf(begin),last=text.indexOf(end),after=last+end.length;
      if(start<0||last<=start||start>0&&text[start-1]!=='\n')return;
      const block=text.slice(start,after);
      nl=block.includes('\r\n')?'\r\n':'\n';
      if(!text.startsWith(nl,after))return;
      const rows=block.split(nl);
      displayName=rows[1]?.slice('- Name: '.length);
      description=rows.length===4?rows[2].slice('- Theme: '.length):'';
      if(!displayName||!valid(displayName,description))return;
      gap=block===render(displayName,description,nl,'')?'':nl;
      if(block!==render(displayName,description,nl,gap)||!text.slice(0,start).endsWith(gap))return;
      prefix=text.slice(0,start-gap.length);
      suffix=text.slice(after+nl.length);
      if(/^\s*-?\s*(?:name|theme)\s*:/im.test(suffix.replace(/[*_`]/g,'')))return;
    }
    const revision=sha(JSON.stringify(['identity-file-v1',job.workspaceId,role,missing,text]));
    return {text,prefix,suffix,nl,gap,missing,result:{role,revision,displayName,description}};
  }
  try{
    const current=inspect(await rpc('agents.files.get',target));
    if(!current)return failed;
    if(!write)return current.result;
    if(current.result.revision!==job.revision)return conflict;
    const {displayName,description}=job;
    if(current.result.displayName===displayName&&current.result.description===description)return current.result;
    const {text,prefix,suffix,nl,gap,missing}=current;
    const block=displayName?gap+render(displayName,description,nl,gap)+nl:suffix?gap:'';
    const content=prefix+block+suffix;
    if(Buffer.byteLength(content)>max)return failed;
    const ack=await rpc('agents.files.set',{...target,expectedWorkspace:workspace,content,
      ...(missing?{expectedMissing:true}:{expectedHash:sha(text)})});
    if(ack?.ok!==true||ack.agentId!==role||ack.workspace!==workspace||
      ack.file?.name!==name||ack.file.hash!==sha(content))return failed;
    const saved=inspect(await rpc('agents.files.get',target));
    if(!saved||saved.text!==content||saved.result.displayName!==displayName||saved.result.description!==description)return failed;
    return saved.result;
  }catch(e){return e?.code==='agent_file_conflict'?conflict:failed}
}
