import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {rankSources,memoryQuery} from './memory-rank.mjs';
import {cleanAnswer} from './ai-control.mjs';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const text=(v,n)=>typeof v==='string'&&v.trim()&&v.length<=n&&v.isWellFormed()&&!v.includes('\0')?v.trim():fail();
const digest=s=>createHash('sha256').update(s).digest('hex');
const types={memory:['style','preference','decision','project'],template:['task'],draft:['docx','pptx','xlsx','site','txt']};
const missing=()=>fail(404,'not_found');

export function workspace(db,{canUse,product,ai,desk,jobs,now=Date.now}){
  db.exec(`CREATE TABLE IF NOT EXISTS personal_items(
    id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,category TEXT NOT NULL,name TEXT NOT NULL,body TEXT NOT NULL,
    enabled INTEGER NOT NULL,revision INTEGER NOT NULL,updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS by_member_kind ON personal_items(owner,kind,updated);
    CREATE TABLE IF NOT EXISTS result_links(
      id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      work TEXT NOT NULL REFERENCES work(id) ON DELETE CASCADE,digest TEXT NOT NULL UNIQUE,
      result TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS link_expiry ON result_links(expires);
    CREATE INDEX IF NOT EXISTS link_owner ON result_links(owner,work)`);
  const one=(q,...p)=>db.prepare(q).get(...p),all=(q,...p)=>db.prepare(q).all(...p),run=(q,...p)=>db.prepare(q).run(...p);
  const allow=(owner,kind)=>{if(!Object.hasOwn(types,kind)||kind!=='draft'&&!canUse(owner,kind==='memory'?'memory':'skills'))fail(403,'forbidden')};
  function result(owner,id){
    const entry=one(`SELECT w.id,w.title,w.result,w.mode,o.format FROM work w
      LEFT JOIN agent_jobs j ON w.id=j.id LEFT JOIN agent_options o ON o.job=w.id
      WHERE w.id=? AND w.user=? AND (w.mode='reply' OR (w.mode='agent' AND j.owner=w.user AND j.state='complete'))`,text(id,64),owner);
    if(!entry?.result)missing();
    return cleanAnswer(db,desk.present(entry),true);
  }
  function memory(owner,prompt){
    if(!canUse(owner,'memory'))return '';
    const rows=all("SELECT category,body,updated FROM personal_items WHERE owner=? AND kind='memory' AND enabled=1 ORDER BY updated DESC LIMIT 60",owner);
    if(!rows.length)return '';
    const query=prompt.replace(/\s+/g,' ').slice(0,190);
    const ranked=memoryQuery(query)?rankSources(query,'hybrid',rows.map((x,i)=>({source:{i,at:x.updated},parts:[['body',x.body]]}))):[];
    const picked=[...new Set([...ranked.map(x=>rows[x.i]),...rows.filter(x=>['style','preference'].includes(x.category))])];
    const notes=[];
    for(const item of picked){
      if(notes.length<4&&Buffer.byteLength(JSON.stringify([...notes,item.body]))<=1200)notes.push(item.body);
    }
    return notes.length?JSON.stringify(notes):'';
  }
  function estimate(owner,d){
    const e=product.entitlement(owner,now(),false),channel=d.channel==='chat'?'chat':'agent';
    const policy=ai.select(e.code,channel,owner);
    const calls=[1,2,3,4].includes(d.calls)?d.calls:1;
    if(!Number.isSafeInteger(d.bytes)||d.bytes<0||d.bytes>130000)fail();
    const samples=all('SELECT input, output FROM ai_ledger WHERE owner=? AND channel=? AND route=? AND input>0 AND output>=0 ORDER BY created DESC LIMIT 24',owner,channel,policy.route);
    const median=(key,fallback)=>samples.length?samples.map(x=>x[key]).sort((a,b)=>a-b)[Math.floor(samples.length/2)]:fallback;
    const base=median('input',channel==='chat'?1600:4200);
    const input=(Math.ceil(d.bytes/3)+base)*calls+(calls-1)*600;
    const output=Math.min(e.outputTokens||4096,Math.max(128,median('output',750)))*calls;
    return {input,output,calls,samples:samples.length,remaining:e.tokens?.enabled?e.tokens.remaining:null,
      usd:policy.input==null||policy.output==null?null:(input*policy.input+output*policy.output)/100000000};
  }
  function action(owner,d){
    if(d.action==='estimate')return estimate(owner,d);
    if(d.action==='recent'){
      const rows=all(`SELECT w.id,w.title,w.created,w.mode FROM work w LEFT JOIN agent_jobs j ON w.id=j.id
        WHERE w.user=? AND (w.mode='reply' OR w.mode='agent' AND j.state='complete' AND j.owner=w.user)
        AND length(w.result)>0 ORDER BY w.created DESC LIMIT 60`,owner);
      return {items:rows.map(x=>desk.present(x))};
    }
    if(d.action==='result'){
      const item=result(owner,d.id);
      // Reference lists stay in the owner's private draft. Public links
      // must always match the separate, exact share preview.
      if(item.mode==='agent'&&item.format==='txt'&&jobs){
        const file=jobs.artifact(owner,d.id);
        if(file.result!==item.result&&file.result.length<=64000)item.draft=file.result;
      }
      return item;
    }
    if(d.action==='links'){
      run('DELETE FROM result_links WHERE expires<=?',now());
      return {items:all('SELECT id,work,expires,substr(result,1,72) AS excerpt FROM result_links WHERE owner=? ORDER BY expires DESC LIMIT 60',owner)};
    }
    if(d.action==='revoke'){
      if(!run('DELETE FROM result_links WHERE id=? AND owner=?',text(d.id,64),owner).changes)missing();
      return {ok:true};
    }
    if(d.action==='share'){
      if(d.confirm!==true||![1,24,168,720].includes(d.hours))fail();
      const {result:body}=result(owner,d.id);
      if(body!==d.preview)fail(409,'stale');
      const id=randomUUID(),key=randomBytes(32).toString('base64url'),expires=now()+d.hours*3600000;
      run('DELETE FROM result_links WHERE expires<=?',now());
      if(one('SELECT count(*) n FROM result_links WHERE owner=?',owner).n>=60)fail(409,'library_full');
      run('INSERT INTO result_links VALUES(?,?,?,?,?,?)',id,owner,d.id,digest(key),body,expires);
      return {id,key,expires};
    }
    const kind=d.kind;
    if(typeof kind!=='string'||!Object.hasOwn(types,kind))fail();
    const find=()=>one('SELECT id,category,name,body,enabled,revision,updated FROM personal_items WHERE owner=? AND id=? AND kind=?',owner,text(d.id,64),kind)||missing();
    if(d.action==='delete'){
      const old=find();
      if(!run('DELETE FROM personal_items WHERE owner=? AND id=? AND revision=?',owner,old.id,d.revision).changes)fail(409,'stale');
      return {ok:true};
    }
    if(kind==='memory'&&d.action==='search'){
      allow(owner,kind);
      if(!memoryQuery(d.query))fail();
      const rows=all("SELECT id,category,name,body,enabled,revision,updated FROM personal_items WHERE owner=? AND kind='memory' ORDER BY updated DESC LIMIT 60",owner);
      const docs=rows.map(({body,...x})=>({source:{...x,at:x.updated},parts:[['name',x.name],['body',body]]}));
      return {items:rankSources(d.query,'hybrid',docs)};
    }
    if(d.action==='list'){
      const items=all('SELECT id,category,name,enabled,revision,updated FROM personal_items WHERE owner=? AND kind=? ORDER BY updated DESC LIMIT 60',owner,kind);
      return {items};
    }
    if(d.action==='read')return find();
    allow(owner,kind);
    if(d.action==='save'){
      const name=text(d.name,100),body=text(d.body,kind==='memory'?380:kind==='template'?1500:64000);
      if(!types[kind].includes(d.category))fail();
      const enabled=Number(kind==='memory'&&d.enabled===true);
      if(d.id){
        const old=find();
        if(!run('UPDATE personal_items SET category=?,name=?,body=?,enabled=?,revision=revision+1,updated=? WHERE id=? AND owner=? AND revision=?',
            d.category,name,body,enabled,now(),old.id,owner,d.revision).changes)fail(409,'stale');
        return find();
      }
      if(kind==='template'&&result(owner,d.source).mode!=='agent')fail();
      if(one('SELECT count(*) n FROM personal_items WHERE owner=? AND kind=?',owner,kind).n>=60)fail(409,'library_full');
      const id=randomUUID();
      run('INSERT INTO personal_items VALUES(?,?,?,?,?,?,?,1,?)',id,owner,kind,d.category,name,body,enabled,now());
      return {id,revision:1};
    }
    fail();
  }
  function view(key){
    if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{43}$/.test(key))missing();
    return one('SELECT result,expires FROM result_links WHERE digest=? AND expires>?',digest(key),now())||missing();
  }
  return {action,view,memory};
}
