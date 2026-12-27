import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readApp} from '../public/interactive-app.js';
import {transformFile,transformSupport} from './transform.mjs';
import {personalMemory,safeMemory} from './personal-memory.mjs';
import {cleanAnswer} from './ai-control.mjs';
import {guideById} from './lord-guides.mjs';
import {renderTemplate,templateFields} from '../public/skill-tools.js';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const text=(v,n)=>typeof v==='string'&&v.trim()&&v.length<=n&&v.isWellFormed()&&!v.includes('\0')?v.trim():fail();
const digest=s=>createHash('sha256').update(s).digest('hex');
const types={memory:['style','preference','decision','project'],template:['task'],draft:['docx','pptx','xlsx','site','txt','app']};
const missing=()=>fail(404,'not_found');

export function workspace(db,{canUse,product,ai,desk,jobs,now=Date.now,embeddings}){
  db.exec(`CREATE TABLE IF NOT EXISTS personal_items(
    id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,category TEXT NOT NULL,name TEXT NOT NULL,body TEXT NOT NULL,
    enabled INTEGER NOT NULL,revision INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS by_member_kind ON personal_items(owner,kind,updated);
    CREATE TABLE IF NOT EXISTS template_guides(
      template TEXT PRIMARY KEY REFERENCES personal_items(id) ON DELETE CASCADE,
      hub TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS template_formats(
      template TEXT PRIMARY KEY REFERENCES personal_items(id) ON DELETE CASCADE,
      format TEXT NOT NULL CHECK(format IN ('auto','txt','site','csv')));
    CREATE TABLE IF NOT EXISTS template_file_required(
      template TEXT PRIMARY KEY REFERENCES personal_items(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS template_pairs(
      template TEXT PRIMARY KEY REFERENCES personal_items(id) ON DELETE CASCADE,
      key TEXT NOT NULL,amount TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS draft_revisions(
      draft TEXT NOT NULL REFERENCES personal_items(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,category TEXT NOT NULL,name TEXT NOT NULL,body TEXT NOT NULL,updated INTEGER NOT NULL,
      PRIMARY KEY(draft,revision));
    CREATE TRIGGER IF NOT EXISTS keep_draft_revision AFTER UPDATE OF revision ON personal_items
      WHEN OLD.kind='draft' AND NEW.revision=OLD.revision+1 BEGIN
        INSERT INTO draft_revisions VALUES(OLD.id,OLD.revision,OLD.category,OLD.name,OLD.body,OLD.updated);
        DELETE FROM draft_revisions WHERE draft=OLD.id AND revision<NEW.revision-25;
      END;
    CREATE TABLE IF NOT EXISTS result_links(
      id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      work TEXT NOT NULL REFERENCES work(id) ON DELETE CASCADE,digest TEXT NOT NULL UNIQUE,
      result TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS link_expiry ON result_links(expires);
    CREATE INDEX IF NOT EXISTS link_owner ON result_links(owner,work);
    CREATE TABLE IF NOT EXISTS draft_links(
      id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      draft TEXT NOT NULL REFERENCES personal_items(id) ON DELETE CASCADE,digest TEXT NOT NULL UNIQUE,
      revision INTEGER NOT NULL,category TEXT NOT NULL,result TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS draft_expiry ON draft_links(expires);
    CREATE INDEX IF NOT EXISTS draft_owner ON draft_links(owner,draft)`);
  const one=(q,...p)=>db.prepare(q).get(...p),all=(q,...p)=>db.prepare(q).all(...p),run=(q,...p)=>db.prepare(q).run(...p);
  const allow=(owner,kind)=>{if(!Object.hasOwn(types,kind)||kind!=='draft'&&!canUse(owner,kind==='memory'?'memory':'skills'))fail(403,'forbidden')};
  // Only a completed task owned by this account can bind a guide. Persist
  // the opaque release ID, never a second copy of its revocable contents.
  function taskGuide(owner,id){
    if(!one("SELECT 1 FROM sqlite_schema WHERE name='task_controls'"))return;
    return one(`SELECT json_extract(t.plan,'$.hub') AS hub FROM task_controls t
      JOIN agent_jobs j ON j.id=t.job WHERE j.owner=? AND j.id=? AND j.state='complete'`,owner,id)?.hub;
  }
  function taskPair(owner,id){
    if(!one("SELECT 1 FROM sqlite_schema WHERE name='agent_references'"))return;
    // Preserve the local comparison path. No input rows, filenames, totals
    // or old approvals belong to a reusable task.
    return one(`SELECT json_extract(r.summary,'$.key') AS key,json_extract(r.summary,'$.amount') AS amount
      FROM agent_references r JOIN agent_jobs j ON j.id=r.job
      WHERE j.owner=? AND j.id=? AND j.state='complete' AND r.summary IS NOT NULL`,owner,id);
  }
  // Keep one input requirement only. Neither the source filename, content,
  // prior project memory nor an approval is saved in the template.
  function taskHasFile(owner,id){
    if(!one("SELECT 1 FROM pragma_table_info('agent_options') WHERE name='context'"))return false;
    const row=one(`SELECT json_extract(o.context,'$.attachment.name') name FROM agent_options o
      JOIN agent_jobs j ON j.id=o.job WHERE j.owner=? AND j.id=? AND j.state='complete'`,owner,id);
    return Boolean(row?.name&&!['project-memory.txt','sources.json'].includes(row.name));
  }
  function requireFile(id,enabled){
    if(enabled)run('INSERT OR IGNORE INTO template_file_required VALUES(?)',id);
    else run('DELETE FROM template_file_required WHERE template=?',id);
  }
  function checkTemplate(owner,ref,request){
    if(ref===undefined)return;
    allow(owner,'template');
    if(!ref||!Number.isSafeInteger(ref.revision)||!Array.isArray(ref.values)||ref.values.length>10)fail();
    const item=action(owner,{action:'read',kind:'template',id:ref.id});
    if(item.revision!==ref.revision)fail(409,'stale');
    const keys=templateFields(item.body);
    if(keys.length!==ref.values.length||ref.values.some(v=>typeof v!=='string'||v.length>1500))fail();
    let title;
    try{title=renderTemplate(item.body,new Map(keys.map((key,index)=>[key,ref.values[index]])))}
    catch{fail()}
    if(title!==request.title)fail(409,'stale');
    if(item.pair){
      if(request.channel!=='pair'||request.key!==item.pair.key||request.amount!==item.pair.amount)fail(409,'stale');
    }else if(item.guide){
      if(!item.guide.id||request.channel!=='guide'||item.guide.id!==request.guide)fail(409,'stale');
    }else if(request.channel!=='agent'||request.format!==item.format)fail(409,'stale');
    if(item.fileRequired&&!request.hasFile)fail(400,'file_required');
  }
  function guideInfo(owner,hub){
    if(!hub)return;
    const current=canUse(owner,'skills')&&guideById(db,owner,hub);
    return current?{id:hub,slug:current.slug}:{unavailable:true};
  }
  function result(owner,id){
    const entry=one(`SELECT w.id,w.title,w.result,w.mode,o.format FROM work w
      LEFT JOIN agent_jobs j ON w.id=j.id LEFT JOIN agent_options o ON o.job=w.id
      WHERE w.id=? AND w.user=? AND (w.mode='reply' OR (w.mode='agent' AND j.owner=w.user AND j.state='complete'))`,text(id,64),owner);
    if(!entry?.result)missing();
    return cleanAnswer(db,desk.present(entry),true);
  }
  const {chat:memory,search}=personalMemory(db,canUse,embeddings);
  function estimate(owner,d){
    if(!Number.isSafeInteger(d.bytes)||d.bytes<0||d.bytes>130000)fail();
    const stamp=now(),e=product.entitlement(owner,stamp,false),channel=d.channel==='chat'?'chat':'agent';
    const policy=ai.select(e.code,channel,owner);
    const calls=[1,2,3,4].includes(d.calls)?d.calls:1;
    const priced=[policy.input,policy.output].every(x=>Number.isFinite(x)&&x>=0);
    // Older workspaces may have no timing table or no cost column yet.
    const history=!priced&&one("SELECT count(*) n FROM pragma_table_info('relay_timings') WHERE lower(name) IN ('work','nanousd')").n===2;
    const samples=all(`SELECT l.input,l.output,${history?'(SELECT t.nanoUSD FROM relay_timings t WHERE t.work=l.work AND t.nanoUSD BETWEEN 1 AND 10000000000000)':'NULL'} nanoUSD
      FROM ai_ledger l WHERE l.owner=? AND l.channel=? AND l.route=? AND l.created BETWEEN ? AND ?
      AND l.input BETWEEN 1 AND 10000000 AND l.output BETWEEN 0 AND 10000000
      ORDER BY l.created DESC,l.work DESC LIMIT 24`,owner,channel,policy.route,stamp-30*86400000,stamp);
    const project=({input,output})=>{
      const incoming=(Math.ceil(d.bytes/3)+input)*calls+(calls-1)*600;
      const outgoing=Math.min(e.outputTokens||4096,Math.max(128,output))*calls;
      return {input:incoming,output:outgoing,total:incoming+outgoing};
    };
    // Rank paired observations. Adding marginal percentiles exaggerates costs
    // when large prompts tend to produce small replies or vice versa.
    const ranked=samples.map(project).sort((a,b)=>a.total-b.total);
    const quantile=(rows,p)=>rows[Math.ceil(rows.length*p)-1];
    const typical=quantile(ranked,.5)??project({input:channel==='chat'?1600:4200,output:750});
    const p90=quantile(ranked,.9)?.total??null;
    const rates=samples.filter(s=>Number.isSafeInteger(s.nanoUSD)&&s.nanoUSD>0)
      .map(s=>s.nanoUSD/(s.input+s.output)).sort((a,b)=>a-b);
    const {input,output,total}=typical;
    // Configured cents per million take precedence, including an explicit zero.
    const usd=priced?(input*policy.input+output*policy.output)/100000000:
      rates.length?quantile(rates,.5)*total/1e9:null;
    return {input,output,calls,samples:samples.length,p90,remaining:e.tokens?.enabled?e.tokens.remaining:null,
      usd,usdSource:priced?'configured':rates.length?'history':'unknown',priceSamples:rates.length};
  }
  function action(owner,d,valid){
    if(d.action==='transformSupport')return transformSupport();
    if(d.action==='transform')return transformFile(d,owner,valid);
    if(d.action==='estimate')return estimate(owner,d);
    if(d.action==='recent'){
      const rows=all(`SELECT w.id,w.title,w.created,w.mode FROM work w LEFT JOIN agent_jobs j ON w.id=j.id
        WHERE w.user=? AND (w.mode='reply' OR w.mode='agent' AND j.state='complete' AND j.owner=w.user)
        AND length(w.result)>0 ORDER BY w.created DESC LIMIT 60`,owner);
      return {items:rows.map(x=>desk.present(x))};
    }
    if(d.action==='result'){
      const item=result(owner,d.id);
      if(item.mode==='agent'&&d.template===true){
        item.guide=guideInfo(owner,taskGuide(owner,d.id));
        item.pair=taskPair(owner,d.id);
        item.fileRequired=!item.pair&&taskHasFile(owner,d.id);
      }
      // Reference lists stay in the owner's private draft. Public links
      // must always match the separate, exact share preview.
      if(item.mode==='agent'&&item.format==='txt'&&jobs){
        const file=jobs.artifact(owner,d.id);
        if(file.result!==item.result&&file.result.length<=64000)item.draft=file.result;
      }
      return item;
    }
    if(['links','share','shareDraft','revoke'].includes(d.action)){
      const at=now();
      run('DELETE FROM result_links WHERE expires<=?',at);
      run('DELETE FROM draft_links WHERE expires<=?',at);
      if(d.action==='links')return {items:all(`SELECT id,work,expires,substr(result,1,72) AS excerpt,NULL AS revision FROM result_links WHERE owner=?
        UNION ALL SELECT id,draft AS work,expires,substr(result,1,72) AS excerpt,revision FROM draft_links WHERE owner=? ORDER BY expires DESC LIMIT 60`,owner,owner)};
      if(d.action==='revoke'){
        const key=text(d.id,64);
        if(!run('DELETE FROM result_links WHERE id=? AND owner=?',key,owner).changes&&
           !run('DELETE FROM draft_links WHERE id=? AND owner=?',key,owner).changes)missing();
        return {ok:true};
      }
      if(d.confirm!==true||![1,24,168,720].includes(d.hours))fail();
      // A saved draft can be shared only by an explicit, revision-bound action.
      // Freeze the reviewed text. Never include its name, origin or attached files.
      const draft=d.action==='shareDraft';
      const record=draft?(one("SELECT body AS result,revision,category FROM personal_items WHERE id=? AND owner=? AND kind='draft'",text(d.id,64),owner)||missing()):result(owner,d.id);
      if(record.result!==d.preview||draft&&record.revision!==d.revision)fail(409,'stale');
      if(one('SELECT (SELECT count(*) FROM result_links WHERE owner=?)+(SELECT count(*) FROM draft_links WHERE owner=?) n',owner,owner).n>=60)fail(409,'library_full');
      const id=randomUUID(),key=randomBytes(32).toString('base64url'),expires=at+d.hours*3600000;
      if(draft)run('INSERT INTO draft_links VALUES(?,?,?,?,?,?,?,?)',id,owner,d.id,digest(key),record.revision,record.category,record.result,expires);
      else run('INSERT INTO result_links VALUES(?,?,?,?,?,?)',id,owner,d.id,digest(key),record.result,expires);
      return {id,key,expires};
    }
    const kind=d.kind;
    if(typeof kind!=='string'||!Object.hasOwn(types,kind))fail();
    const find=()=>one('SELECT id,category,name,body,enabled,revision,updated FROM personal_items WHERE owner=? AND id=? AND kind=?',owner,text(d.id,64),kind)||missing();
    if(kind==='draft'&&['versions','version','restore'].includes(d.action)){
      const current=find();
      if(d.action==='versions')return {revision:current.revision,items:all(
        'SELECT revision,name,category,updated FROM draft_revisions WHERE draft=? ORDER BY revision DESC LIMIT 25',current.id)};
      if(!Number.isSafeInteger(d.target)||d.target<1)fail();
      const old=one('SELECT revision,name,category,body,updated FROM draft_revisions WHERE draft=? AND revision=?',current.id,d.target)||missing();
      if(d.action==='version')return old;
      // Restoration is a new head. A competing edit or a stale preview
      // cannot be replaced, and public snapshots remain unchanged.
      if(!Number.isSafeInteger(d.revision)||!run(`UPDATE personal_items SET name=?,category=?,body=?,revision=revision+1,updated=?
        WHERE id=? AND owner=? AND kind='draft' AND revision=?`,old.name,old.category,old.body,now(),current.id,owner,d.revision).changes)fail(409,'stale');
      return find();
    }
    if(d.action==='delete'){
      const old=find();
      if(!run('DELETE FROM personal_items WHERE owner=? AND id=? AND revision=?',owner,old.id,d.revision).changes)fail(409,'stale');
      return {ok:true};
    }
    if(kind==='memory'&&['search','preview'].includes(d.action))return search(owner,d,valid);
    if(d.action==='list'){
      const items=all('SELECT id,category,name,enabled,revision,updated FROM personal_items WHERE owner=? AND kind=? ORDER BY updated DESC LIMIT 60',owner,kind);
      return {items};
    }
    if(d.action==='read'){
      const item=find();
      if(kind==='template'){
        item.guide=guideInfo(owner,one('SELECT hub FROM template_guides WHERE template=?',item.id)?.hub);
        item.pair=one('SELECT key,amount FROM template_pairs WHERE template=?',item.id);
        item.fileRequired=Boolean(one('SELECT 1 FROM template_file_required WHERE template=?',item.id));
        item.format=one('SELECT format FROM template_formats WHERE template=?',item.id)?.format??'auto';
      }
      return item;
    }
    allow(owner,kind);
    if(d.action==='save'){
      const name=text(d.name,100),body=text(d.body,kind==='memory'?380:kind==='template'?1500:64000);
      if(!types[kind].includes(d.category))fail();
      if(kind==='draft'&&d.category==='app'){try{readApp(body)}catch{fail()}}
      if(kind==='template'&&d.format!==undefined&&!['txt','site','csv','auto'].includes(d.format))fail();
      if(kind==='template'&&d.fileRequired!==undefined&&typeof d.fileRequired!=='boolean')fail();
      if(kind==='template'&&templateFields(body).length>10)fail();
      if(kind==='template'&&(!safeMemory(name)||!safeMemory(body.replaceAll('\r\n','\n').replaceAll('\t',' '))))fail(400,'unsafe_memory');
      if(kind==='memory'&&(!safeMemory(name)||!safeMemory(body)))fail(400,'unsafe_memory');
      const enabled=Number(kind==='memory'&&d.enabled===true);
      if(d.id){
        const old=find();
        // Repeated downloads and saves must not evict meaningful revisions.
        if(kind==='draft'&&old.revision===d.revision&&old.name===name&&old.body===body&&old.category===d.category)return old;
        db.exec('SAVEPOINT update_personal_item');
        try{
          if(!run('UPDATE personal_items SET category=?,name=?,body=?,enabled=?,revision=revision+1,updated=? WHERE id=? AND owner=? AND revision=?',
              d.category,name,body,enabled,now(),old.id,owner,d.revision).changes)fail(409,'stale');
          if(kind==='template'&&d.format!==undefined)run('INSERT OR REPLACE INTO template_formats VALUES(?,?)',old.id,d.format);
          if(kind==='template'&&d.fileRequired!==undefined){
            if(d.fileRequired&&one('SELECT 1 FROM template_pairs WHERE template=?',old.id))fail();
            requireFile(old.id,d.fileRequired);
          }
          db.exec('RELEASE update_personal_item');
        }catch(e){db.exec('ROLLBACK TO update_personal_item; RELEASE update_personal_item');throw e}
        return find();
      }
      if(kind==='template'&&result(owner,d.source).mode!=='agent')fail();
      if(one('SELECT count(*) n FROM personal_items WHERE owner=? AND kind=?',owner,kind).n>=60)fail(409,'library_full');
      const id=randomUUID();
      const hub=kind==='template'&&taskGuide(owner,d.source);
      const pair=kind==='template'&&taskPair(owner,d.source);
      if(hub&&!guideInfo(owner,hub)?.id)fail(409,'stale');
      db.exec('SAVEPOINT create_personal_item');
      try{
        run('INSERT INTO personal_items VALUES(?,?,?,?,?,?,?,1,?)',id,owner,kind,d.category,name,body,enabled,now());
        if(pair)run('INSERT INTO template_pairs VALUES(?,?,?)',id,pair.key,pair.amount);
        if(kind==='template'&&!pair)requireFile(id,d.fileRequired??taskHasFile(owner,d.source));
        if(hub)run('INSERT INTO template_guides VALUES(?,?)',id,hub);
        if(kind==='template'&&d.format!==undefined)run('INSERT INTO template_formats VALUES(?,?)',id,d.format);
        db.exec('RELEASE create_personal_item');
      }catch(e){db.exec('ROLLBACK TO create_personal_item; RELEASE create_personal_item');throw e}
      return {id,revision:1};
    }
    fail();
  }
  function view(key){
    if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{43}$/.test(key))missing();
    const hash=digest(key),at=now();
    return one('SELECT result,expires FROM result_links WHERE digest=? AND expires>?',hash,at)||
      one('SELECT result,expires,category FROM draft_links WHERE digest=? AND expires>?',hash,at)||missing();
  }
  return {action,view,memory,checkTemplate};
}
