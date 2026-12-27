// User-authored project facts are reference data. A project never provisions
// a service, reuses an approval, or imports another project's conversation.
import {safeMemory} from './personal-memory.mjs';

const safeExcerpt=str=>safeMemory(str.replace(/\r\n/g,'\n').replaceAll('\t',' '));
const fields=['goals','files','decisions','fixes','preferences','open','services','progress'];
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};

export function projectBrain(db,present){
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
    if(raw===undefined)return; // A legacy edit must not erase existing fields.
    if(!get('SELECT 1 FROM projects WHERE owner=? AND id=?',owner,id))fail(404,'not_found');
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
    context(owner,get('SELECT * FROM projects WHERE owner=? AND id=?',owner,id));
  }

  function context(owner,p,request){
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
    const fits=()=>Buffer.byteLength(JSON.stringify(data))<=24000;
    if(!fits())fail(413,'too_large');
    function append(key,entry){
      const rows=data[key]??=[];
      rows.push(entry);
      if(!fits())rows.pop();
    }
    if(recall){
      // Current facts are computed from project-owned tasks, never cached
      // into other projects. Exclude partial and sensitive output.
      const history=db.prepare(`SELECT w.id,w.title,w.result,j.state,j.updated
        FROM project_tasks p JOIN work w ON p.id=w.id JOIN agent_jobs j ON j.id=w.id
        WHERE p.project=? AND w.user=? AND j.owner=w.user AND w.mode='agent'
        AND j.state IN ('complete','running','queued','paused','uncertain')
        ORDER BY j.updated DESC,w.id DESC LIMIT 20`).all(p.id,owner);
      for(const entry of history){
        if(!safeMemory(entry.title))continue;
        const brief=present(entry).title.slice(0,190).toWellFormed();
        if(entry.state==='complete'){
          if(data.lastCompleted||!entry.result||!safeExcerpt(entry.result))continue;
          append('lastCompleted',{brief,at:entry.updated,excerpt:entry.result.slice(0,750).toWellFormed()});
        }else if((data.pending?.length??0)<4)append('pending',{brief,state:entry.state});
      }
    }
    for(const pin of drafts??[]){
      const item=get("SELECT name,body FROM personal_items WHERE id=? AND owner=? AND kind='draft' AND revision=?",pin.id,owner,pin.revision);
      if(!item)continue; // Do not expose a replaced or deleted revision.
      append('linkedFiles',{name:item.name,revision:pin.revision,excerpt:item.body.slice(0,650).toWellFormed()});
    }
    if(!fits())fail(413,'too_large');
    return {name:'project-memory.txt',content:JSON.stringify(data)};
  }
  return {brain,save,context};
}
