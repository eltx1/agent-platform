// Keep the browser-facing schema closed. No paths, prompt fields or arbitrary
// RPC arguments can be supplied by the member.
const exact=(o,names)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&
  Object.keys(o).length===names.length&&names.every(key=>Object.hasOwn(o,key));
const role=id=>['platform','coding','marketing','research','data'].includes(id);
const revision=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
function allowed(c){
  return exact(c,['language','detail','format','tone'])&&
    ['auto','ar','en'].includes(c.language)&&['auto','brief','detailed'].includes(c.detail)&&
    ['auto','bullets','paragraphs'].includes(c.format)&&['auto','friendly','formal'].includes(c.tone);
}
export function validPreferences(job){
  const read=job?.action==='preferences.get';
  return (read||job?.action==='preferences.set')&&
    exact(job,read?['workspaceId','action','role']:['workspaceId','action','role','revision','choices'])&&
    typeof job.workspaceId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId)&&
    role(job.role)&&(read||revision(job.revision)&&allowed(job.choices));
}
export function cleanPreferences(value){
  if(exact(value,['error'])&&['conflict','unverified'].includes(value.error))return {error:value.error};
  if(!exact(value,['role','revision','choices'])||!role(value.role)||!revision(value.revision)||!allowed(value.choices))
    throw Error('Unverified agent preferences');
  const {language,detail,format,tone}=value.choices;
  return {role:value.role,revision:value.revision,choices:{language,detail,format,tone}};
}

// Serialized and run inside a single owner's agent container. The only bytes
// allowed back out are our four enum choices, role and opaque revision.
export async function preferences(job,rpc){
  const {createHash}=await import('node:crypto');
  const sha=text=>createHash('sha256').update(text).digest('hex');
  const unverified={error:'unverified'},conflict={error:'conflict'};
  const role=job?.role,name='USER.md',limit=16*1024;
  if(!['platform','coding','marketing','research','data'].includes(role)||
      !['preferences.get','preferences.set'].includes(job.action))return unverified;
  const target={agentId:role,name};
  const path='/home/node/.openclaw/workspace'+(role==='platform'?'':'-'+role);
  const options={
    language:{auto:'Match the language of my request.',ar:'Prefer Arabic replies.',en:'Prefer English replies.'},
    detail:{auto:'Adapt the level of detail to the task.',brief:'Prefer concise answers.',detailed:'Prefer detailed answers.'},
    format:{auto:'Choose a suitable format for the task.',bullets:'Prefer bullet lists.',paragraphs:'Prefer short paragraphs.'},
    tone:{auto:'Adapt the tone to the task.',friendly:'Prefer a friendly tone.',formal:'Prefer a formal tone.'}
  };
  const keys=Object.keys(options);
  const tag='LORD-AI-REPLY-PREFERENCES';
  const begin='<!-- '+tag+' v1 '+role+' begin -->',end='<!-- '+tag+' v1 '+role+' end -->';
  const heading='## Reply preferences for new tasks';
  const render=(values,nl)=>[begin,heading,...keys.map(k=>'- '+options[k][values[k]]),end].join(nl);
  const write=job.action==='preferences.set';
  if(write&&(!job.choices||Object.keys(job.choices).length!==keys.length||
      !keys.every(k=>Object.hasOwn(job.choices,k)&&typeof job.choices[k]==='string'&&Object.hasOwn(options[k],job.choices[k]))))
    return unverified;
  // A missing file, an empty file, and another agent/account's file must
  // never share a revision. Never return the raw workspace or its file hash.
  function inspect(data){
    const file=data?.file,workspace=data?.workspace;
    if(workspace!==path||data.agentId!==role||file?.name!==name||file.path!==workspace+'/'+name)return;
    const {missing}=file,text=missing?'':file.content;
    if(missing===true){
      if(file.expectedAbsent!==true||file.content!==undefined||file.hash!==undefined)return;
    }else if(missing!==false||typeof text!=='string'||!text.isWellFormed()||/[\u0000\ufffd]/.test(text)||
      Buffer.byteLength(text)>limit||file.size!==Buffer.byteLength(text)||file.hash!==sha(text))return;
    const revision=sha(JSON.stringify(['preferences-v1',job.workspaceId,role,workspace,missing,text]));
    const choices=Object.fromEntries(keys.map(k=>[k,'auto']));
    let start=text.length,after=text.length,nl=text.includes('\r\n')?'\r\n':'\n';
    if(text.toUpperCase().includes(tag)){
      // Refuse to modify duplicate, broken, manually edited or newer blocks.
      if(text.toUpperCase().split(tag).length!==3)return;
      start=text.indexOf(begin);
      const last=text.indexOf(end);
      if(start<0||last<=start||start>0&&text[start-1]!=='\n')return;
      after=last+end.length;
      if(after!==text.length&&!/^\r?\n/.test(text.slice(after)))return;
      const block=text.slice(start,after);
      nl=block.includes('\r\n')?'\r\n':'\n';
      const lines=block.split(nl);
      for(const [i,key] of keys.entries()){
        const choice=Object.keys(options[key]).find(id=>lines[2+i]==='- '+options[key][id]);
        if(!choice)return;
        choices[key]=choice;
      }
      if(render(choices,nl)!==block)return;
    }
    return {workspace,missing,text,start,after,nl,result:{role,revision,choices}};
  }
  try{
    const current=inspect(await rpc('agents.files.get',target));
    if(!current)return unverified;
    if(!write)return current.result;
    if(job.revision!==current.result.revision)return conflict;
    if(keys.every(k=>job.choices[k]===current.result.choices[k]))return current.result;
    const {text,start,after,nl,workspace,missing}=current;
    const gap=start===text.length&&start>0?(text.endsWith(nl)?nl:nl+nl):'';
    const content=text.slice(0,start)+gap+render(job.choices,nl)+text.slice(after);
    if(Buffer.byteLength(content)>limit)return unverified;
    // Let OpenClaw check for an intervening write inside its mutation queue.
    const ack=await rpc('agents.files.set',{...target,content,expectedWorkspace:workspace,
      ...(missing?{expectedMissing:true}:{expectedHash:sha(text)})});
    if(ack?.ok!==true||ack.agentId!==role||ack.workspace!==workspace||
        ack.file?.name!==name||ack.file.hash!==sha(content))return unverified;
    const saved=inspect(await rpc('agents.files.get',target));
    if(!saved||saved.workspace!==workspace||saved.text!==content)return unverified;
    return saved.result;
  }catch(e){return e?.code==='agent_file_conflict'?conflict:unverified}
}
