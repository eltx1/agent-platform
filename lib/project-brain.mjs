import {runtimeFor} from './runtime-policy.mjs';
import {membershipFor} from './platform.mjs';
// User-authored project facts are reference data. A project never provisions
// a service, reuses an approval, or imports another project's conversation.
import {createHash} from 'node:crypto';
import {cleanAnswer} from './ai-control.mjs';
import {safeMemory} from './personal-memory.mjs';

const safeExcerpt=str=>safeMemory(str.replace(/\r\n/g,'\n').replaceAll('\t',' '));
const fields=['goals','files','decisions','fixes','preferences','open','services','progress'];
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};

// Keep the conclusion of a long result. It often contains the last verified
// step and the open question, which a prefix-only excerpt would drop.
function excerpt(result,limit=750){
  if(result.length<=limit)return result;
  const split=Math.floor((limit-3)*0.59);
  const first=result.slice(0,split).replace(/[\ud800-\udbff]$/u,'');
  const last=result.slice(-(limit-3-split)).replace(/^[\udc00-\udfff]/u,'');
  return first+'\n…\n'+last;
}

// A preview can become obsolete without a project edit, e.g. when a job
// finishes or a linked file is replaced. Compare the exact bounded snapshot.
export const projectStamp=(p,file)=>createHash('sha256').update(JSON.stringify([p.id,p.updated,file?.content??''])).digest('hex');

export function projectBrain(db,present,now=Date.now){
  db.exec(`CREATE TABLE IF NOT EXISTS project_brains(
    project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS project_brain_tasks ON project_tasks(project,id);`);
  const get=(q,...args)=>db.prepare(q).get(...args);
  const brain=id=>{
    const row=get('SELECT body FROM project_brains WHERE project=?',id);
    return row&&JSON.parse(row.body);
  };
  function save(owner,id,raw){
    const project=get('SELECT * FROM projects WHERE owner=? AND id=?',owner,id);
    if(!project)fail(404,'not_found');
    if(!safeMemory(project.name)||!safeExcerpt(project.memory))fail(400,'unsafe_memory');
    if(raw===undefined)return; // A legacy edit must not erase existing fields.
    if(raw===null){
      db.prepare('DELETE FROM project_brains WHERE project=?').run(id);
      return;
    }
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>![...fields,'recall','drafts'].includes(k)))fail();
    const item={};
    for(const key of fields){
      const value=raw[key]??'';
      if(typeof value!=='string'||!value.isWellFormed()||value.length>650)fail();
      if(!safeMemory(value))fail(400,'unsafe_memory');
      if(value.trim())item[key]=value.trim();
    }
    if(raw.recall!==undefined&&typeof raw.recall!=='boolean')fail();
    if(raw.recall)item.recall=true;
    if(raw.drafts!==undefined){
      if(!Array.isArray(raw.drafts)||raw.drafts.length>3)fail();
      const seen=new Set();
      for(const pin of raw.drafts){
        if(typeof pin?.id!=='string'||pin.id.length>64||!Number.isSafeInteger(pin.revision)||seen.has(pin.id))fail();
        const file=get("SELECT name,body FROM personal_items WHERE id=? AND owner=? AND kind='draft' AND revision=?",pin.id,owner,pin.revision);
        if(!file)fail(409,'stale');
        if(!safeMemory(file.name)||!safeExcerpt(file.body))fail(400,'unsafe_memory');
        seen.add(pin.id);
        (item.drafts??=[]).push({id:pin.id,revision:pin.revision});
      }
    }
    if(!Object.keys(item).length)return save(owner,id,null);
    db.prepare('INSERT OR REPLACE INTO project_brains VALUES(?,?)').run(id,JSON.stringify(item));
    // Reject oversized fixed notes inside the original project transaction.
    context(owner,project);
  }

  // Source IDs and omission reasons are for the owner's preview only.
  // Keep them separate from the attachment sent to an agent or model.
  function context(owner,p,request,trace={}){
    function omitted(reason){
      const reasons=trace.omissions??=[];
      if(!reasons.includes(reason))reasons.push(reason);
    }
    if(!safeMemory(p.name)||!safeExcerpt(p.memory))fail(400,'unsafe_memory');
    const value=brain(p.id);
    const legacy=p.memory?{name:'project-memory.txt',content:p.memory}:null;
    if(!value)return legacy;
    // Dynamic open tasks and completed results change after the first send.
    // Keep a repeated, owner-bound request on its original attachment.
    if(request){
      const previous=get(`SELECT o.context FROM agent_requests r JOIN project_tasks t ON t.id=r.job
        JOIN agent_options o ON o.job=t.id WHERE r.owner=? AND r.request=? AND t.project=?`,owner,request,p.id);
      if(previous?.context)return JSON.parse(previous.context).attachment;
    }
    const {recall,drafts,...notes}=value;
    const data={project:p.name,notes,...(p.memory?{memory:p.memory}:{})};
    const configured=get("SELECT 1 FROM sqlite_schema WHERE name='runtime_policy'");
    const runtime=runtimeFor(db,configured?membershipFor(db,owner,now()).code:'');
    const fits=()=>Buffer.byteLength(JSON.stringify(data))<=runtime.contextBytes;
    if(!fits())fail(413,'too_large');
    // Reserve space for the exact links the owner selected before adding
    // optional history. Never quietly evict a file to fit the latest answer.
    for(const pin of drafts??[]){
      const item=get("SELECT name,body FROM personal_items WHERE id=? AND owner=? AND kind='draft' AND revision=?",pin.id,owner,pin.revision);
      if(!item){omitted('revision');continue}
      if(!safeMemory(item.name)||!safeExcerpt(item.body)){omitted('protected');continue}
      (data.linkedFiles??=[]).push({name:item.name,revision:pin.revision,excerpt:item.body.slice(0,650).toWellFormed()});
    }
    if(!fits())fail(413,'too_large');
    function append(key,entry){
      const rows=data[key]??=[];
      rows.push(entry);
      if(!fits()){
        rows.pop();
        if(!rows.length)delete data[key];
        return false;
      }
      return true;
    }
    if(recall){
      // Separate queries keep active work from pushing the last completed
      // result out of a busy project. Pending requests only contribute a
      // count. A saved result never confers authority for another action.
      const scoped=`FROM project_tasks p JOIN work w ON p.id=w.id JOIN agent_jobs j ON j.id=w.id
        WHERE p.project=? AND w.user=? AND j.owner=w.user AND w.mode='agent'`;
      const done=get(`SELECT w.id,w.title,w.result,j.updated,p.role ${scoped} AND j.state='complete'
        ORDER BY j.updated DESC,w.id DESC LIMIT 1`,p.id,owner);
      const brief=row=>present(row).title.slice(0,190).toWellFormed();
      const waiting=get(`SELECT count(DISTINCT r.job) AS n FROM task_reviews r
        JOIN project_tasks p ON p.id=r.job JOIN work w ON w.id=r.job
        WHERE p.project=? AND w.user=? AND r.owner=w.user AND w.mode='agent'
        AND r.state='pending' AND r.expires>?`,p.id,owner,now()).n;
      if(waiting){
        data.awaitingApproval=waiting;
        if(!fits()){delete data.awaitingApproval;omitted('context')}
      }
      if(done?.result){
        const safe=safeMemory(done.title)&&safeExcerpt(done.result);
        const title=safe&&brief(done);
        const body=safe&&cleanAnswer(db,{title,result:done.result},true).result;
        if(!body||!safeExcerpt(body))omitted('protected');
        else{
          // Small plan budgets still get a useful head and conclusion.
          // Measure actual UTF-8 JSON, including Arabic and escaped text.
          const entry={brief:title,at:done.updated,role:done.role,excerpt:excerpt(body)};
          while(!append('lastCompleted',entry)){
            const limit=Math.floor(entry.excerpt.length*0.75);
            if(limit<80){omitted('context');break}
            entry.excerpt=excerpt(body,limit);
          }
          if(data.lastCompleted?.length){
            trace.source=done.id;
            trace.shortened=entry.excerpt!==body;
          }
        }
      }
      const open=db.prepare(`SELECT w.id,w.title,j.state,j.updated ${scoped}
        AND j.state IN ('running','queued','paused','uncertain','failed')
        AND (j.state<>'failed' OR j.updated>?)
        ORDER BY CASE j.state WHEN 'uncertain' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END,j.updated DESC,w.id DESC LIMIT 20`)
        .all(p.id,owner,done?.updated??0);
      for(const entry of open){
        if((data.pending?.length??0)>=runtime.history){omitted('history');break}
        if(!safeMemory(entry.title)){omitted('protected');continue}
        if(append('pending',{brief:brief(entry),state:entry.state,at:entry.updated}))
          (trace.pendingSources??=[]).push(entry.id);
        else omitted('context');
      }
    }
    return {name:'project-memory.txt',content:JSON.stringify(data)};
  }
  return {brain,save,context};
}
