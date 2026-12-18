// The v2026.12.6 skills.update handler changes skills.entries for the whole
// gateway. This per-agent inventory deliberately uses only skills.status.
const catalog='1password apple-notes apple-reminders bear-notes blogwatcher blucli camsnap clawhub coding-agent control-ui create-blobster create-template creative-project diagram-maker eightctl text-assistance gh-issues gifgrep github gog goplaces healthcheck himalaya mcporter meme-maker model-usage nano-pdf node-connect node-inspect-debugger notion obsidian audio-transcription local-transcription openhue oracle ordercli peekaboo python-debugpy sag sherpa-onnx-tts skill-creator songsee sonoscli spike spotify-player summarize things-mac tmux trello visualize weather xurl'.split(' ');
const role=id=>['platform','coding','marketing','research','data'].includes(id);
const exact=(value,keys)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));

export function validSkills(job){
  return exact(job,['workspaceId','action','role'])&&job.action==='skills.status'&&role(job.role)&&
    typeof job.workspaceId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId);
}

export function cleanSkills(value){
  const fail=()=>{throw Error('Unverified skills')};
  const reasons=['software','service','settings','system','files'];
  if(!exact(value,['role','items'])||!role(value.role)||!Array.isArray(value.items)||
      value.items.length>catalog.length)fail();
  const ids=new Set(),items=[];
  for(const entry of value.items){
    if(!exact(entry,['id','state','missing']))fail();
    const {id,state,missing}=entry;
    if(!catalog.includes(id)||ids.has(id)||!['eligible','disabled','restricted','missing','hidden'].includes(state)||
        !Array.isArray(missing)||missing.length>reasons.length||new Set(missing).size!==missing.length||
        !missing.every(key=>reasons.includes(key))||state==='missing'&&!missing.length||
        (state==='eligible'||state==='hidden')&&missing.length)fail();
    ids.add(id);
    items.push({id,state,missing:[...missing]});
  }
  return {role:value.role,items};
}

// Serialized into a fixed program in the owner's container. Never forward a
// description, config key, bin name, path, recipe or other gateway text.
export async function skills(job,rpc){
  const fail=()=>{throw Error('Unverified skills')};
  const role=job?.role;
  if(!['platform','coding','marketing','research','data'].includes(role)||job.action!=='skills.status'||
      Object.keys(job).length!==3||typeof job.workspaceId!=='string'||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId))fail();
  const workspace='/home/node/.openclaw/workspace'+(role==='platform'?'':'-'+role);
  let report;
  try{report=await rpc('skills.status',{agentId:role})}catch{fail()}
  if(report?.agentId!==role||report.workspaceDir!==workspace||!Array.isArray(report.skills))fail();
  const catalog='1password apple-notes apple-reminders bear-notes blogwatcher blucli camsnap clawhub coding-agent control-ui create-blobster create-template creative-project diagram-maker eightctl gemini gh-issues gifgrep github gog goplaces healthcheck himalaya mcporter meme-maker model-usage nano-pdf node-connect node-inspect-debugger notion obsidian openai-whisper-api openai-whisper openhue oracle ordercli peekaboo python-debugpy sag sherpa-onnx-tts skill-creator songsee sonoscli spike spotify-player summarize things-mac tmux trello visualize weather xurl'.split(' ');
  // Pinned SKILL.md names. Validate provenance and native key before mapping
  // provider-specific names to the neutral identifiers used by the web app.
  const aliases={gemini:'text-assistance','openai-whisper-api':'audio-transcription','openai-whisper':'local-transcription'};
  const items=[],seen=new Set();
  for(const skill of report.skills){
    if(!skill||typeof skill!=='object'||typeof skill.name!=='string')fail();
    const id=skill.name;
    if(!catalog.includes(id))continue;
    if(seen.has(id))fail();
    seen.add(id);
    if(skill.source!=='openclaw-bundled'||skill.bundled!==true||skill.skillKey!==id)continue;
    if(!['disabled','blockedByAllowlist','blockedByAgentFilter','eligible','modelVisible'].every(k=>typeof skill[k]==='boolean')||
      !['bins','anyBins','env','config','os'].every(k=>Array.isArray(skill.missing?.[k]))||
      (skill.missingFiles!==undefined&&skill.missingFiles!==true))fail();
    const m=skill.missing,missing=[];
    if(m.bins.length||m.anyBins.length)missing.push('software');
    if(m.env.length)missing.push('service');
    if(m.config.length)missing.push('settings');
    if(m.os.length)missing.push('system');
    if(skill.missingFiles)missing.push('files');
    const state=skill.blockedByAllowlist||skill.blockedByAgentFilter?'restricted':
      skill.disabled?'disabled':missing.length?'missing':!skill.eligible?'restricted':
      !skill.modelVisible?'hidden':'eligible';
    items.push({id,state,missing});
  }
  items.sort((a,b)=>catalog.indexOf(a.id)-catalog.indexOf(b.id));
  return {role,items:items.map(({id,state,missing})=>({id:aliases[id]??id,state,missing}))};
}
