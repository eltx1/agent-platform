import {cleanAnswer} from './ai-control.mjs';
import {jobAllowed} from './agent-policy.mjs';
import {memoryQuery,rankSources} from './memory-rank.mjs';
import {profiles} from './task-controls.mjs';

const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const id=x=>typeof x==='string'&&/^[0-9a-z_-]{1,64}$/i.test(x);
const exact=(data,keys)=>Object.keys(data).length===keys.length&&keys.every(k=>Object.hasOwn(data,k));
const access=(owner,engine,valid)=>{
  if(!valid()||!engine.canUse(owner,'memory'))fail(403,'forbidden');
  const grants=new Map();
  return k=>{
    if(!grants.has(k))grants.set(k,engine.canUse(owner,k)===true);
    return grants.get(k);
  };
};

// A source link can ask about only the session to which this completed task
// is still bound. A reset, deletion, changed project, or revoked right while
// waiting for OpenClaw invalidates the check. Session keys never leave here.
async function verify(db,user,d,{desk,engine},valid){
  if(!exact(d,['action','id'])||!id(d.id))fail();
  const owner=user.id;
  const source=db.prepare(`SELECT s.sessionGroup,p.id project,s.specialist role
    FROM agent_specialists s JOIN project_tasks pt ON s.job=pt.id AND pt.role=s.specialist
    JOIN projects p ON p.id=pt.project JOIN project_threads g ON g.project=p.id
      AND g.role=s.specialist AND g.sessionGroup=s.sessionGroup
    JOIN work w ON w.id=pt.id AND w.user=p.owner
    JOIN agent_jobs j ON j.id=w.id AND j.owner=w.user AND j.state='complete'
    WHERE w.mode='agent' AND p.owner=? AND w.id=?`);
  const read=()=>source.get(owner,d.id);
  const row=read();
  const allowed=()=>valid()&&engine.canUse(owner,'memory')&&jobAllowed(db,owner,d.id,engine.canUse);
  if(!row||!allowed())fail(404,'not_found');
  const bound=()=>{
    const fresh=read();
    return fresh?.sessionGroup===row.sessionGroup&&fresh.role===row.role&&fresh.project===row.project&&allowed();
  };
  const status=await desk.session(user,{action:'session.status',project:row.project,role:row.role},engine,bound);
  if(!bound())fail(409,'stale');
  return {found:status.found===true};
}

export async function recall(db,user,d,{desk,engine},valid){
  const owner=user.id;
  let can=access(owner,engine,valid);
  if(d.action==='recall.verify')return verify(db,user,d,{desk,engine},valid);
  if(d.action!=='recall'||!exact(d,['action','scope','query','mode','native','before'])||
    !['hybrid','keyword'].includes(d.mode)||typeof d.scope!=='string'||typeof d.native!=='boolean'||
    !memoryQuery(d.query)||d.before!==null&&!id(d.before))fail();
  const {scope,mode,before}=d,query=d.query.trim();
  const project=scope.startsWith('p:')?scope.slice(2):null;
  const role=scope.startsWith('agent:')?scope.slice(6):null;
  const roles=['platform',...profiles.filter(can)];
  if(project!==null?!id(project):role!==null?!['platform',...profiles].includes(role):
     !['all','projects','sessions','tasks','chats'].includes(scope))fail();
  if(role&&!roles.includes(role)||scope==='sessions'&&!can('continuity'))fail(403,'forbidden');
  if(role&&(!d.native||before)||d.native&&(!role&&scope!=='all'||before)||scope==='projects'&&before)fail();

  const notes=[],checked=[],indexes={hybrid:0,keyword:0,unknown:0};
  if(d.native){
    // The gateway adapter validates the live managed block, never raw search
    // snippets, filenames or session directory contents. Serialize per owner.
    const until=Date.now()+80000;
    for(const profile of role?[role]:roles){
      if(Date.now()>=until)break;
      try{
        const note=await engine.request(user,mode==='keyword'?{action:'memory.get',role:profile}:
          {action:'memory.search',role:profile,query},'memory',valid);
        if(note.role!==profile||typeof note.note!=='string')fail(502,'unverified');
        checked.push(profile);
        if(note.note&&mode==='hybrid')indexes[note.searchMode==='hybrid'?'hybrid':note.searchMode==='fts-only'?'keyword':'unknown']++;
        if(note.note)notes.push({source:{kind:'agent',role:profile},parts:[['note',note.note]],related:note.related===true});
      }catch(e){
        if(e.status===403||role)throw e;
        // Still present locally available results on a cold or busy gateway.
        break;
      }
    }
    can=access(owner,engine,valid);
    if(checked.some(k=>k!=='platform'&&!can(k)))fail(403,'forbidden');
  }

  const docs=[...notes];
  if(project&&!db.prepare('SELECT 1 FROM projects WHERE owner=? AND id=?').get(owner,project))fail(404,'not_found');
  if(!before&&(scope==='all'||scope==='projects'||project)){
    for(const p of db.prepare(`SELECT id,name,memory,updated FROM projects WHERE owner=? AND (? IS NULL OR id=?)
      ORDER BY updated DESC LIMIT 40`).all(owner,project,project)){
      docs.push({source:{kind:'project',id:p.id,title:p.name,at:p.updated},parts:[['name',p.name],['note',p.memory||'']]});
    }
  }
  let next=null;
  if(!role&&scope!=='projects'){
    const pivot=before?db.prepare('SELECT created,id FROM work WHERE user=? AND id=?').get(owner,before):null;
    if(before&&!pivot)fail(404,'not_found');
    const chats=scope==='all'||scope==='chats',tasks=scope!=='chats';
    // No drafts, archived chats, tool outputs, project attachment snapshots,
    // deleted links, or hidden system prompts. Compare the ownership of both
    // ends of every link rather than relying on the current tenant alone.
    const cursor=db.prepare(`SELECT w.id,w.title,w.result,w.created,w.mode,c.id thread,c.title chatName,
        p.id project,p.name projectName,pt.role,s.sessionGroup,o.format,
        (o.context IS NOT NULL OR f.work IS NOT NULL) attached
      FROM work w
      LEFT JOIN conversation_entries e ON e.work=w.id
      LEFT JOIN conversations c ON c.id=e.thread AND c.user=w.user AND c.archived=0
      LEFT JOIN chat_files f ON f.work=w.id
      LEFT JOIN agent_jobs j ON j.id=w.id AND j.owner=w.user
      LEFT JOIN agent_options o ON o.job=w.id
      LEFT JOIN project_tasks pt ON pt.id=w.id
      LEFT JOIN projects p ON p.id=pt.project AND p.owner=w.user
      LEFT JOIN agent_specialists s ON s.job=w.id
      LEFT JOIN project_threads g ON g.role=pt.role AND g.project=p.id AND g.sessionGroup=s.sessionGroup
      WHERE w.user=? AND (w.created,w.id)<(?,?) AND
        ((? AND w.mode='reply' AND c.id IS NOT NULL) OR
         (? AND w.mode='agent' AND j.state='complete' AND (pt.project IS NULL OR p.id IS NOT NULL)
            AND (? IS NULL OR p.id=?) AND (s.sessionGroup IS NULL OR g.project IS NOT NULL)
            AND (?=0 OR g.project IS NOT NULL)))
      ORDER BY w.created DESC,w.id DESC LIMIT 65`);
    let size=0,last=null,count=0;
    for(const w of cursor.iterate(owner,pivot?.created??Number.MAX_SAFE_INTEGER,pivot?.id??'',+chats,+tasks,project,project,+(scope==='sessions'))){
      if(count>=64||count&&size+w.title.length+w.result.length>72000){next=last;break}
      last=w.id;count++;
      const chat=w.mode==='reply';
      if(!chat&&!jobAllowed(db,owner,w.id,(_,k)=>can(k)))continue;
      size+=w.title.length+w.result.length;
      const result=cleanAnswer(db,w,!!w.attached).result;
      const source={id:w.id,at:w.created,kind:chat?'chat':w.sessionGroup?'session':'task',
        title:(chat?w.chatName:w.title).slice(0,110).toWellFormed()};
      if(chat)source.thread=w.thread;
      if(!chat&&w.role)source.role=w.role;
      if(!chat&&w.project){source.project=w.project;source.projectName=w.projectName}
      docs.push({source,parts:[['question',w.title],['answer',result]]});
    }
  }
  const matches=rankSources(query,mode,docs);
  if(!valid())fail(403,'forbidden');
  return {matches,next,examined:docs.length,notesChecked:checked.length,...(d.native&&mode==='hybrid'?{indexes}:{}),
    incomplete:d.native&&checked.length!==(role?1:roles.length)};
}
