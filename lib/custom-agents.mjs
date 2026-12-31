import {createHash,randomUUID} from 'node:crypto';
import {chatFiles} from './chat-files.mjs';
import {sensitive} from './studio.mjs';
import {validLookupRequest} from './web-lookup.mjs';
import {assistantBinding,assistantPrompt,assistantTools,permitsLookup} from './assistant-policy.mjs';
import {releaseBuild} from './worker-release.mjs';

const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
function exact(data,keys){
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==keys.length||
    !keys.every(k=>Object.hasOwn(data,k)))fail();
}
function text(s,max){
  if(typeof s!=='string'||!s.trim()||s.length>max||!s.isWellFormed()||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(s))fail();
  return s.trim();
}

export function customAgents(db,{jobs,desk,engine}){
  db.exec(`CREATE TABLE IF NOT EXISTS custom_agents(
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, name TEXT NOT NULL, specialty TEXT NOT NULL, personality TEXT NOT NULL,
    files TEXT NOT NULL, tools TEXT NOT NULL, updated INTEGER NOT NULL,
    request TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(owner,request));
  CREATE INDEX IF NOT EXISTS custom_agents_owner ON custom_agents(owner,updated DESC);
  CREATE TABLE IF NOT EXISTS custom_agent_styles(
    assistant TEXT NOT NULL REFERENCES custom_agents(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, name TEXT NOT NULL, specialty TEXT NOT NULL,
    personality TEXT NOT NULL, updated INTEGER NOT NULL,
    PRIMARY KEY(assistant,revision)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS custom_agent_runs(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE,
    owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assistant TEXT NOT NULL, request TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(owner,request));
  CREATE INDEX IF NOT EXISTS custom_agent_history ON custom_agent_runs(owner,assistant);`);
  const files=chatFiles(db),pending=new Set();
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const value=fn();db.exec('COMMIT');return value}
    catch(error){db.exec('ROLLBACK');throw error}
  }
  function find(owner,id,revision){
    const row=uuid(id)&&one('SELECT * FROM custom_agents WHERE owner=? AND id=?',owner,id);
    if(!row)fail(404,'not_found');
    if(revision!==undefined&&revision!==row.revision)fail(409,'stale');
    return row;
  }
  function details(owner,id){
    const {revision,name,specialty,personality,files,tools}=find(owner,id);
    const recent=all(`SELECT w.id,w.title,coalesce(j.state,'draft') state FROM custom_agent_runs a
      JOIN work w ON w.id=a.job AND w.user=a.owner LEFT JOIN agent_jobs j ON j.id=w.id AND j.owner=a.owner
      WHERE a.owner=? AND a.assistant=? ORDER BY w.created DESC,w.rowid DESC LIMIT 6`,owner,id);
    return {id,revision,name,specialty,personality,files:JSON.parse(files),tools:JSON.parse(tools),recent};
  }
  function invalidate(owner,id){
    // Never replay an old approval under an edited profile. Running turns
    // are checked by the relay and worker again before releasing a result.
    db.prepare(`UPDATE task_reviews SET state='expired' WHERE owner=? AND state='pending'
      AND job IN (SELECT job FROM custom_agent_runs WHERE owner=? AND assistant=?)`).run(owner,owner,id);
    for(const {job} of all(`SELECT job FROM custom_agent_runs a JOIN agent_jobs j ON a.job=j.id AND a.owner=j.owner
      WHERE a.owner=? AND a.assistant=? AND j.state='queued'`,owner,id))jobs.cancel(owner,job);
  }
  // Never retain deleted files, file names, prior permissions or task data
  // in style history. A restore is a new revision of the current profile.
  function archive(row,next){
    if(['name','specialty','personality'].every(key=>row[key]===next[key]))return;
    const configured=Number(process.env.LORD_ASSISTANT_STYLE_HISTORY);
    const limit=Number.isSafeInteger(configured)&&configured>0?Math.min(configured,100):20;
    db.prepare('INSERT INTO custom_agent_styles VALUES(?,?,?,?,?,?)')
      .run(row.id,row.revision,row.name,row.specialty,row.personality,row.updated);
    db.prepare(`DELETE FROM custom_agent_styles WHERE assistant=? AND revision IN (
      SELECT revision FROM custom_agent_styles WHERE assistant=? ORDER BY revision DESC LIMIT -1 OFFSET ?)`)
      .run(row.id,row.id,limit);
  }
  function styles(owner,d){
    const restore=d.action==='restoreStyle',clear=d.action==='clearStyles';
    exact(d,['action','id','revision',...(restore?['from']:[]),...(restore||clear?['confirm']:[])]);
    if(!Number.isSafeInteger(d.revision)||restore&&(!Number.isSafeInteger(d.from)||d.from<1||d.from>=d.revision)||
       (restore||clear)&&d.confirm!==true)fail();
    return atomic(()=>{
      const current=find(owner,d.id,d.revision);
      if(clear){
        db.prepare('DELETE FROM custom_agent_styles WHERE assistant=?').run(current.id);
        return {ok:true};
      }
      if(!restore)return {items:all(`SELECT revision,name,specialty,personality,updated
        FROM custom_agent_styles WHERE assistant=? ORDER BY revision DESC`,current.id)};
      const source=one('SELECT name,specialty,personality FROM custom_agent_styles WHERE assistant=? AND revision=?',current.id,d.from);
      if(!source)fail(404,'not_found');
      archive(current,source);
      invalidate(owner,current.id);
      db.prepare(`UPDATE custom_agents SET revision=revision+1,name=?,specialty=?,personality=?,updated=?
        WHERE owner=? AND id=?`).run(source.name,source.specialty,source.personality,Date.now(),owner,current.id);
      return {id:current.id,revision:current.revision+1};
    });
  }
  function save(owner,d,can){
    const editing=d.action==='update';
    exact(d,['action','name','specialty','personality','tools','files',...(editing?['id','revision']:['request'])]);
    if(editing&&!Number.isSafeInteger(d.revision))fail();
    const name=text(d.name,60),specialty=text(d.specialty,180),personality=text(d.personality,480);
    if(/[\r\n\t]/.test(name)||!Array.isArray(d.files)||!Array.isArray(d.tools)||
      new Set(d.tools).size!==d.tools.length||d.tools.some(k=>!assistantTools.includes(k)))fail();
    if(d.tools.length&&!permitsLookup(can))fail(403,'forbidden');
    if(d.files.length>6)fail(413,'too_large');
    const names=new Set();
    const content=JSON.stringify(d.files.map(f=>{
      exact(f,['name','content']);
      const file=files.parse(f);
      text(file.content,24000);text(file.name,160);
      const key=file.name.normalize('NFKC').toLowerCase();
      if(names.has(key))fail(400,'duplicate_file');
      names.add(key);return file;
    }));
    if(Buffer.byteLength(content)>24000)fail(413,'too_large');
    const tools=JSON.stringify([...d.tools].sort());
    const fields=[name,specialty,personality,content,tools];
    return atomic(()=>{
      if(editing){
        archive(find(owner,d.id,d.revision),{name,specialty,personality});
        invalidate(owner,d.id);
        db.prepare(`UPDATE custom_agents SET revision=revision+1,name=?,specialty=?,personality=?,files=?,tools=?,updated=?
          WHERE owner=? AND id=?`).run(...fields,Date.now(),owner,d.id);
        return {id:d.id,revision:d.revision+1};
      }
      if(!uuid(d.request))fail();
      const digest=hash(fields),prior=one('SELECT id,digest,revision FROM custom_agents WHERE owner=? AND request=?',owner,d.request);
      if(prior){
        if(prior.digest!==digest)fail(409,'request_conflict');
        return {id:prior.id,revision:prior.revision};
      }
      if(one('SELECT count(*) n FROM custom_agents WHERE owner=?',owner).n>=40)fail(409,'assistant_limit');
      const id=randomUUID();
      db.prepare('INSERT INTO custom_agents VALUES(?,?,1,?,?,?,?,?,?,?,?)').run(id,owner,...fields,Date.now(),d.request,digest);
      return {id,revision:1};
    });
  }
  async function run(user,d,valid,can,previous=null){
    exact(d,['action','id','revision','request','title','tool','query']);
    if(!uuid(d.request)||!Number.isSafeInteger(d.revision))fail();
    const owner=user.id,{id,revision,tool}=d,title=text(d.title,950);
    if(/^(?:Read page|اقرأ الصفحة) https:/iu.test(title))fail();
    const plan={assistant:{id,revision,tool}};
    const guard=()=>{
      if(!valid())fail(403,'forbidden');
      return assistantBinding(db,owner,plan,can);
    };
    find(owner,id,revision);
    const agent=guard();
    const prompt=assistantPrompt(agent,title);
    let lookup;
    if(tool){
      let query=text(d.query,tool==='web_fetch'?700:250);
      if(tool==='web_fetch')query=URL.parse(query)?.href;
      lookup={role:'research',action:tool==='web_fetch'?'research.fetch':'research.web',query};
      if(!validLookupRequest(lookup))fail();
    }else if(d.query!=='')fail();
    const digest=hash([plan,title,lookup,previous]);
    const receipt=()=>{
      const row=one(`SELECT a.job id,a.digest,j.state FROM custom_agent_runs a
        LEFT JOIN agent_jobs j ON j.id=a.job AND j.owner=a.owner WHERE a.owner=? AND a.request=?`,owner,d.request);
      if(!row)return;
      if(row.digest!==digest)fail(409,'request_conflict');
      return {id:row.id,review:!row.state};
    };
    const prior=receipt();
    if(prior)return prior;
    const key=owner+'/'+d.request;
    if(pending.has(key))fail(409,'workspace_busy');
    pending.add(key);
    try{
      // An older worker cannot resolve private references at dispatch.
      const build=releaseBuild(db);
      if(!jobs.projectSessions||process.env.AGENT_EXTENDED_PROTOCOL!=='1'||build&&!build.aligned||
        !(await engine.status(user)).work)fail(503,'upgrade_pending');
      guard();
      let content='{}';
      if(lookup){
        const evidence=await engine.request(user,lookup,'lookup',()=>Boolean(guard()));
        guard();
        if(tool==='web_search'?!evidence?.items?.length:!evidence?.text)fail(503,'no_sources');
        content=JSON.stringify({tool,query:lookup.query,evidence});
        if(Buffer.byteLength(content)>24000)fail(413,'too_large');
      }
      return atomic(()=>{
        guard();
        const existing=receipt();
        if(existing)return existing;
        const review=sensitive(title);
        // Only the public lookup snapshot is saved with the task. Private
        // reference bytes are resolved from this exact revision at dispatch.
        const {id:job}=jobs.draft(owner,title,null,{requestId:'assistant-'+d.request,run:!review,plan,
          format:'txt',previous,file:{name:'assistant-context.json',content},
          assistantBytes:Buffer.byteLength(prompt+agent.files)-Buffer.byteLength(title)});
        db.prepare('INSERT INTO custom_agent_runs VALUES(?,?,?,?,?)').run(job,owner,id,d.request,digest);
        return review?desk.submit(owner,job):{id:job};
      });
    }finally{pending.delete(key)}
  }
  async function action(user,d,valid){
    if(!valid())fail(403,'forbidden');
    const owner=user.id,can=k=>engine.canUse(owner,k);
    switch(d?.action){
      case 'list':{
        exact(d,['action']);
        return {items:all(`SELECT id,revision,name,specialty,json_array_length(files) files,
          json_array_length(tools) tools FROM custom_agents WHERE owner=? ORDER BY updated DESC,rowid DESC`,owner),
          tools:permitsLookup(can)?assistantTools:[]};
      }
      case 'read':exact(d,['action','id']);return details(owner,d.id);
      case 'create':case 'update':return save(owner,d,can);
      case 'styles':case 'restoreStyle':case 'clearStyles':return styles(owner,d);
      case 'delete':{
        exact(d,['action','id','revision','confirm']);
        if(d.confirm!==true||!Number.isSafeInteger(d.revision))fail();
        return atomic(()=>{
          find(owner,d.id,d.revision);
          invalidate(owner,d.id);
          db.prepare('DELETE FROM custom_agents WHERE owner=? AND id=?').run(owner,d.id);
          return {ok:true};
        });
      }
      case 'run':return run(user,d,valid,can);
      case 'follow':{
        exact(d,['action','previous','title','request']);
        // The user picks a completed result, never an alternate profile,
        // session, tool or revision. Replies never repeat a prior lookup.
        const parent=uuid(d.previous)&&one(`SELECT c.plan FROM custom_agent_runs a
          JOIN task_controls c ON c.job=a.job JOIN agent_jobs j ON j.id=a.job AND j.owner=a.owner
          WHERE a.owner=? AND a.job=? AND j.state='complete'`,owner,d.previous);
        if(!parent)fail(404,'not_found');
        const {id,revision}=JSON.parse(parent.plan).assistant;
        return run(user,{action:'run',id,revision,tool:null,query:'',title:d.title,request:d.request},valid,can,d.previous);
      }
      default:fail();
    }
  }
  return {action};
}
