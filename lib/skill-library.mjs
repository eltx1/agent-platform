import {createHash,randomUUID} from 'node:crypto';
import {guideById,guides} from './lord-guides.mjs';
import {sensitive} from './studio.mjs';

// Only ClawHub's public native registry. Never import archives or package
// dependencies, accept a custom registry, send cookies, or follow redirects.
const root='https://clawhub.ai/api/v1/';
// Text-only community candidates reviewed against the public registry.
// A pin is not a grant. The operator must inspect and approve each release.
// Never silently replace a reviewed version, even if a slug is re-used.
const shortlist=[
  ['harrylabsj','decision-matrix','1.0.0','309d03f1aa216b798569e06b1f1da48ec72e2ffcf7e4436a39d37a4a3b99c5a9'],
  ['mmsample97','prd-template','0.1.0','f66304b2a969ee535c15b0485a15df7e6b11cec606199489b107bf21a38128bc'],
  ['linuszz','root-cause-analysis','1.0.0','b84d614301fb5934e866385ef624d1b7f300365429e5fb68f8ab8a9ddaf1413e'],
  ['terrycarter1985','markdown-table-generator','1.0.0','5ee3765857efb3c221dd22b282ff2c9f9a2d5aa70bc03fc6ce465a57ea1967b7'],
  ['mike47512','release-notes','1.0.0','f6d0b801a47b67ced8a8aabf0ac5590f0361c833af5f2a9933a2a519463b39ea'],
  ['huajianjiu000','professional-email-writer','1.0.0','838bb13860243725c8cc03a4fe92b33427c227e1c4ea5b37fbd27f3472abf517']
].map(([publisher,slug,version,sha])=>Object.freeze({publisher,slug,version,sha}));
const slugOK=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9-]{0,79}$/.test(v);
const ownerOK=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(v);
const verOK=v=>typeof v==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?(?:\+[A-Za-z0-9.-]+)?$/.test(v)&&v.length<=64;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const unavailable=()=>fail(502,'registry_unavailable');
const blocked=reason=>fail(409,'skill_ineligible_'+reason);
const stale=()=>fail(409,'stale');
const safe=v=>typeof v==='string'&&v.isWellFormed()&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(v);
const exact=(d,fields)=>d&&Object.keys(d).length===fields.length&&fields.every(k=>Object.hasOwn(d,k));
const validId=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
const hashOK=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
// Download exactly one root guide. A publisher may include a license,
// readme, changelog, skill card or registry metadata alongside it. Those files are
// never fetched, stored, rendered, or supplied as model context.
function textGuide(files){
  if(!Array.isArray(files)||!files.length)blocked('files');
  const seen=new Set();
  let guide;
  for(const file of files){
    const path=file?.path;
    if(typeof path!=='string'||seen.has(path.toLowerCase()))blocked('files');
    seen.add(path.toLowerCase());
    if(path==='SKILL.md'||path==='skill.md')guide=file;
    else if(!/^(?:README(?:[.-][a-z]{2,3}(?:[-_][a-z]{2,4})?)?\.md|CHANGELOG\.md|LICENSE(?:\.md|\.txt)?|_meta\.json|skill-card\.md)$/i.test(path))
      blocked('attachments');
  }
  if(!guide)blocked('files');
  return guide;
}
export function publicSkills(transport=fetch){
  async function read(path,params,raw=false){
    const url=new URL(path,root);
    url.search=new URLSearchParams(params).toString();
    const max=raw?18000:524288;
    try{
      const response=await transport(url,{redirect:'error',signal:AbortSignal.timeout(9000),credentials:'omit',
        headers:{Accept:raw?'text/plain, application/octet-stream':'application/json'}});
      if(!response.ok||!response.body||Number(response.headers.get('content-length'))>max){
        await response.body?.cancel();throw Error();
      }
      const parts=[];
      let size=0;
      for await(const part of response.body){
        if((size+=part.length)>max)throw Error();
        parts.push(part);
      }
      const bytes=Buffer.concat(parts);
      return raw?bytes:JSON.parse(bytes.toString('utf8'));
    }catch{unavailable()}
  }
  // Current discovery responses may omit the version. Resolve a bounded
  // number of missing identities from public detail records, never from a
  // third-party install URL. Inspection still rechecks all three fields.
  const cleanInfo=info=>!info.moderation||(!info.moderation.isSuspicious&&!info.moderation.isMalwareBlocked&&info.moderation.verdict==='clean');
  async function resolve(slug,publisher,version,summary){
    const info=await read('skills/'+slug,publisher?{ownerHandle:publisher}:{});
    const handle=info?.owner?.handle,latest=info?.latestVersion?.version;
    if(info?.skill?.slug!==slug||!ownerOK(handle)||!verOK(latest)||
       publisher&&publisher.toLowerCase()!==handle.toLowerCase()||version&&version!==latest||
       info.skill.installKind&&info.skill.installKind!=='clawhub'||!cleanInfo(info))return null;
    return {slug,publisher:handle,version:latest,summary:safe(info.skill.summary)?info.skill.summary.slice(0,300):summary};
  }
  async function search(query){
    if(!safe(query)||!query.trim()||query.length>100||/[\r\n]/.test(query))fail();
    const q=query.trim(),direct=/^@?([a-z0-9_.-]+)\/([a-z0-9-]+)$/i.exec(q);
    if(direct&&ownerOK(direct[1])&&slugOK(direct[2])){
      const item=await resolve(direct[2],direct[1],null,'');
      return {items:item?[item]:[]};
    }
    const data=await read('search',{q,nonSuspiciousOnly:'true',limit:'12'});
    if(!Array.isArray(data?.results))unavailable();
    let remaining=4;
    const pending=[];
    for(const row of data.results.slice(0,12)){
      if(!slugOK(row?.slug)||row.source&&row.source!=='clawhub'||row.install?.kind&&row.install.kind!=='clawhub')continue;
      const publisher=row.ownerHandle??row.owner?.handle??row.publisher?.handle??row.native?.ownerHandle;
      const version=row.version??row.native?.version?.version;
      if(publisher!=null&&!ownerOK(publisher)||version!=null&&!verOK(version))continue;
      const summary=safe(row.summary)?row.summary.slice(0,300):'';
      if(publisher&&version)pending.push({slug:row.slug,publisher,version,summary});
      else if(remaining>0){
        remaining--;
        pending.push(resolve(row.slug,publisher,version,summary));
      }
    }
    const results=await Promise.allSettled(pending);
    if(results.length&&results.every(x=>x.status==='rejected'))unavailable();
    return {items:results.flatMap(x=>x.status==='fulfilled'&&x.value?[x.value]:[])};
  }
  async function inspect({slug,publisher,version},{license}={}){
    if(!slugOK(slug)||!ownerOK(publisher)||!verOK(version))fail();
    const path='skills/'+slug,owner={ownerHandle:publisher};
    const info=await read(path,owner);
    if(info?.owner?.handle!==publisher||info?.skill?.slug!==slug||info.latestVersion?.version!==version)stale();
    if(license&&info.latestVersion?.license!==license)blocked('license');
    if(!cleanInfo(info)||info.skill.installKind&&info.skill.installKind!=='clawhub')blocked('registry');
    const release=await read(path+'/versions/'+encodeURIComponent(version),owner);
    const v=release?.version,security=v?.security,files=v?.files;
    if(v?.version!==version||release.skill?.slug&&release.skill.slug!==slug||
       release.owner?.handle&&release.owner.handle!==publisher)stale();
    const file=textGuide(files);
    if(!Number.isInteger(file.size)||file.size<1||file.size>18000)blocked('size');
    if(!hashOK(file.sha256))blocked('digest');
    if(security?.status!=='clean'||security.hasScanResult!==true)blocked('scan');
    if(security.hasWarnings!==false)blocked('warnings');
    const bytes=await read(path+'/file',{...owner,path:file.path,version},true);
    const sha=digest(bytes),body=bytes.toString('utf8');
    if(sha!==file.sha256||bytes.length!==file.size)blocked('digest');
    if(!safe(body)||!body.trim()||!/^---\r?\n[\s\S]+?\r?\n---\r?\n[\s\S]*\S/.test(body))blocked('format');
    // It remains inert Markdown. The parser does not interpret YAML, run
    // commands, fetch resources, or install bins even if a declaration is missed.
    const meta=body.split(/\r?\n---\r?\n/,1)[0];
    if(/(?:^|[\s{,"'])(?:requires|install|bins|anyBins|primaryEnv|command-dispatch|command-tool|allowed-tools|hooks)["']?\s*:/im.test(meta))blocked('requirements');
    // A clean scan authenticates the bytes, not a publisher's version claim.
    // Check simple root-level declarations without evaluating arbitrary YAML.
    const declarations=[...meta.matchAll(/^(?:version|"version"|'version')[ \t]*:([^\r\n]*)/gim)];
    if(declarations.length){
      const field=declarations[0][1].replace(/[ \t]+#.*$/,'').trim();
      const raw=field.replace(/^(["'])(.*)\1$/,'$2').replace(/^v(?=\d)/,'');
      if(declarations.length!==1||raw!==version)blocked('version');
    }
    return {slug,publisher,version,sha,body,...(files.length>1?{omitted:files.length-1}:{})};
  }
  return {search,inspect};
}

export function skillLibrary(db,{jobs,desk,engine,product,catalog=publicSkills()}){
  db.exec(`CREATE TABLE IF NOT EXISTS member_skills(
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    slug TEXT NOT NULL, publisher TEXT NOT NULL, version TEXT NOT NULL, sha TEXT NOT NULL,
    body TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','approved','declined','installed','revoked')),
    created INTEGER NOT NULL, reviewer TEXT, decided INTEGER,
    UNIQUE(owner,publisher,slug,version)
  );
  CREATE TABLE IF NOT EXISTS shared_guides(
    id TEXT PRIMARY KEY, slug TEXT NOT NULL, publisher TEXT NOT NULL, version TEXT NOT NULL, sha TEXT NOT NULL,
    body TEXT NOT NULL, active INTEGER NOT NULL, reviewer TEXT NOT NULL, decided INTEGER NOT NULL,
    UNIQUE(publisher,slug,version,sha));
  CREATE INDEX IF NOT EXISTS member_skills_queue ON member_skills(state,created);
  CREATE TABLE IF NOT EXISTS skill_ratings(
    guide TEXT NOT NULL, sha TEXT NOT NULL,
    owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5),
    PRIMARY KEY(guide,sha,owner)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS skill_ratings_owner ON skill_ratings(owner);
  CREATE TRIGGER IF NOT EXISTS skill_rating_remove AFTER DELETE ON member_skills
    BEGIN DELETE FROM skill_ratings WHERE guide=OLD.id AND owner=OLD.owner; END;
  CREATE TRIGGER IF NOT EXISTS skill_rating_revoke AFTER UPDATE OF state ON member_skills
    WHEN NEW.state='revoked'
    BEGIN DELETE FROM skill_ratings WHERE guide=OLD.id AND owner=OLD.owner; END;`);
  const columns='id,slug,publisher,version,sha,state,created';
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const exactPin=(pin,row)=>['publisher','slug','version','sha'].every(k=>pin[k]===row?.[k]);
  // Compare only a member's own installed versions, or a public release for
  // operator review. Compute a bounded linear changed span. Two 18 kB files
  // do not need a quadratic edit matrix or a remote comparison service.
  function compare(row,owner){
    if(!row||!safe(row.body)||digest(row.body)!==row.sha)stale();
    const args=[row.publisher,row.slug,row.version];
    const previous=owner?
      one(`SELECT sha,version,body FROM member_skills WHERE publisher=? AND slug=? AND version!=?
        AND state='installed' AND owner=? ORDER BY created DESC,rowid DESC LIMIT 1`,...args,owner):
      one(`SELECT sha,version,body FROM shared_guides WHERE publisher=? AND slug=? AND version!=?
        AND active=1 ORDER BY decided DESC,rowid DESC LIMIT 1`,...args);
    if(!previous)return row;
    if(!safe(previous.body)||digest(previous.body)!==previous.sha)return {...row,comparison:{invalid:true}};
    const before=previous.body.split('\n'),after=row.body.split('\n');
    const min=Math.min(before.length,after.length);
    let start=0,tail=0;
    while(start<min&&before[start]===after[start])start++;
    while(tail<min-start&&before.at(-1-tail)===after.at(-1-tail))tail++;
    const block=lines=>lines.slice(start,lines.length-tail).join('\n');
    return {...row,comparison:{scope:owner?'installed':'published',version:previous.version,sha:previous.sha,
      identical:previous.sha===row.sha,line:start+1,before:block(before),after:block(after),
      beforeLines:before.length-start-tail,afterLines:after.length-start-tail}};
  }
  function verifyPin(row,d,owner){
    if(!row||!safe(row.body)||!row.body||Buffer.byteLength(row.body)>18000||digest(row.body)!==row.sha||
       !exactPin({...d,sha:d.sha??row.sha},row))stale();
    const prior=one('SELECT sha FROM member_skills WHERE owner=? AND publisher=? AND slug=? AND version=?',
      owner,row.publisher,row.slug,row.version);
    if(prior&&prior.sha!==row.sha)fail(409,'skill_republished');
    return row;
  }
  // Aggregate only the caller's visible grants. A private copy never shares
  // votes with another installation, even if both files have identical bytes.
  function ratings(owner,items){
    const keys=JSON.stringify(items.map(({id,sha})=>[id,sha]));
    const rows=db.prepare(`SELECT r.guide, count(*) AS count, avg(r.stars) AS average,
        max(CASE WHEN r.owner=? THEN r.stars END) AS mine
      FROM json_each(?) AS k JOIN skill_ratings AS r
        ON r.guide=json_extract(k.value,'$[0]') AND r.sha=json_extract(k.value,'$[1]')
      GROUP BY r.guide`).all(owner,keys);
    const byId=new Map(rows.map(({guide,...summary})=>[guide,summary]));
    return id=>byId.get(id)??{count:0,average:null,mine:null};
  }
  function rate(owner,d){
    if(!exact(d,['action','id','sha','stars'])||!validId(d.id)||!hashOK(d.sha)||
       d.stars!==null&&(!Number.isInteger(d.stars)||d.stars<1||d.stars>5))fail();
    db.exec('BEGIN IMMEDIATE');
    try{
      const row=guideById(db,owner,d.id);
      if(!row||row.sha!==d.sha||digest(row.body)!==row.sha)stale();
      if(d.stars===null)db.prepare('DELETE FROM skill_ratings WHERE guide=? AND sha=? AND owner=?').run(d.id,d.sha,owner);
      else db.prepare(`INSERT INTO skill_ratings(guide,sha,owner,stars) VALUES(?,?,?,?)
        ON CONFLICT(guide,sha,owner) DO UPDATE SET stars=excluded.stars`).run(d.id,d.sha,owner,d.stars);
      const rating=ratings(owner,[row])(d.id);
      db.exec('COMMIT');
      return {rating};
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  function publish(user,row){
    if(!row||digest(row.body)!==row.sha)stale();
    if(one('SELECT count(*) n FROM shared_guides WHERE active=1').n>=100)fail(409,'library_full');
    db.prepare(`INSERT INTO shared_guides VALUES(?,?,?,?,?,?,1,?,?)
      ON CONFLICT(publisher,slug,version,sha) DO UPDATE SET active=1,reviewer=excluded.reviewer,decided=excluded.decided`)
      .run(randomUUID(),row.slug,row.publisher,row.version,row.sha,row.body,user.id,Date.now());
    return {active:true};
  }
  async function curate(user,d,valid){
    const check=()=>{if(!valid()||!product.admin(user))fail(403,'forbidden')};
    check();
    const publishNow=d.action==='publishCandidate';
    if(!['inspectCandidate','publishCandidate'].includes(d.action)||
       !exact(d,publishNow?['action','sha','revision']:['action','sha']))fail();
    const pin=shortlist.find(x=>x.sha===d.sha);
    if(!pin)fail();
    const prior=()=>one('SELECT id,decided,active FROM shared_guides WHERE publisher=? AND slug=? AND version=? AND sha=?',
      pin.publisher,pin.slug,pin.version,pin.sha);
    const release=await catalog.inspect(pin,{license:'MIT-0'});
    check();
    if(!exactPin(pin,release)||digest(release.body)!==pin.sha)stale();
    const row=prior(),revision=row?.decided??null;
    if(!publishNow)return compare({...pin,body:release.body,revision,active:!!row?.active});
    if(row?.active||d.revision!==revision)stale();
    return publish(user,release);
  }
  function admin(user,d){
    if(!product.admin(user))fail(403,'forbidden');
    if(d.action==='queue'&&exact(d,['action','after'])){
      if(d.after!==null&&!Number.isSafeInteger(d.after))fail();
      // Keyset pagination. Do not reveal who requested a skill, their tasks
      // or their other installed skills. The review concerns public bytes.
      const rows=db.prepare(`SELECT rowid AS cursor,${columns} FROM member_skills
        WHERE state IN ('pending','approved','installed') AND rowid>? ORDER BY rowid LIMIT 21`).all(d.after??0);
      return {items:rows.slice(0,20),after:rows.length>20?rows[19].cursor:null};
    }
    if(d.action==='shortlist'&&exact(d,['action'])){
      const live=db.prepare('SELECT publisher,slug,version,sha FROM shared_guides WHERE active=1').all();
      return {items:shortlist.map(pin=>({...pin,active:live.some(row=>exactPin(pin,row))}))};
    }
    if(d.action==='published'&&exact(d,['action']))
      return {items:db.prepare("SELECT id,slug,publisher,version,sha FROM shared_guides WHERE active=1 ORDER BY decided DESC LIMIT 100").all()};
    if(!validId(d.id))fail();
    if(['publish','unpublish'].includes(d.action)&&exact(d,['action','id','sha'])&&hashOK(d.sha)){
      if(d.action==='unpublish'){
        if(!db.prepare('UPDATE shared_guides SET active=0,reviewer=?,decided=? WHERE id=? AND sha=? AND active=1').run(user.id,Date.now(),d.id,d.sha).changes)stale();
        return {active:false};
      }
      const row=one("SELECT * FROM member_skills WHERE id=? AND sha=? AND state IN ('approved','installed')",d.id,d.sha);
      return publish(user,row);
    }
    if(d.action==='review'&&exact(d,['action','id'])){
      const row=one('SELECT '+columns+',body FROM member_skills WHERE id=?',d.id)||stale();
      // Keep revocation and decline available even after a storage mismatch.
      if(!safe(row.body)||digest(row.body)!==row.sha)return {...row,body:'',changed:true};
      return compare(row);
    }
    const transitions={approve:['pending','approved'],decline:['pending','declined'],revoke:['approved','revoked','installed']};
    if(!exact(d,['action','id','sha'])||!hashOK(d.sha)||!Object.hasOwn(transitions,d.action))fail();
    const [from,to,other]=transitions[d.action];
    const check=d.action==='approve';
    const body=check&&one("SELECT body FROM member_skills WHERE id=? AND sha=? AND state='pending'",d.id,d.sha)?.body;
    if(check&&(!safe(body)||digest(body)!==d.sha))stale();
    const r=db.prepare('UPDATE member_skills SET state=?,reviewer=?,decided=? WHERE id=? AND sha=? AND state IN (?,?)'+
      (check?' AND body=?':'')).run(to,user.id,Date.now(),d.id,d.sha,from,other??from,...(check?[body]:[]));
    if(!r.changes)stale();
    return {state:to};
  }
  async function action(user,d,valid){
    const owner=user.id;
    const check=(...keys)=>{
      if(!valid()||!product.entitlement(owner,Date.now(),false).agent||keys.some(k=>!engine.canUse(owner,k)))fail(403,'forbidden');
    };
    if(!d||typeof d.action!=='string')fail();
    if(d.action==='remove'&&validId(d.id)&&exact(d,['action','id'])){
      if(!valid())fail(403,'forbidden');
      if(!db.prepare('DELETE FROM member_skills WHERE id=? AND owner=?').run(d.id,owner).changes)stale();
      return {removed:true};
    }
    if(d.action==='acp'){
      if(!exact(d,['action','title','request','source'])||!safe(d.source)||Buffer.byteLength(d.source)>20000)fail();
      check('coding');
      const state=await engine.status(user);
      if(!state.acp||!jobs.projectSessions||d.source&&!state.acpSource)fail(503,'upgrade_pending');
      check('coding');
      return submit(owner,d,{acp:true},d.source?{name:'source.txt',content:d.source}:null);
    }
    check('skills');
    if(d.action==='rate')return rate(owner,d);
    if(d.action==='catalog'&&exact(d,['action'])){
      const entries=db.prepare('SELECT id,slug,publisher,version,sha,length(CAST(body AS BLOB)) AS bytes FROM shared_guides WHERE active=1 ORDER BY decided DESC LIMIT 100').all();
      const installed=db.prepare(`SELECT id,slug,publisher,version,sha,length(CAST(body AS BLOB)) AS bytes
        FROM member_skills WHERE owner=? AND state='installed' ORDER BY created DESC LIMIT 20`).all(owner);
      // Keep both grants visible when a personal copy also has a shared
      // release. They can be revoked independently and templates bind one ID.
      const items=[...installed.map(x=>({...x,personal:true})),...guides.map(({body,...info})=>({...info,bytes:Buffer.byteLength(body)})),...entries];
      const rating=ratings(owner,items);
      return {items:items.map(x=>({...x,rating:rating(x.id),
        ...(shortlist.some(pin=>exactPin(pin,x))?{pinned:true}:{})}))};
    }
    if(d.action==='guide'&&exact(d,['action','id'])&&validId(d.id)){
      const row=guideById(db,owner,d.id);
      if(!row||digest(row.body)!==row.sha)stale();
      return {body:row.body,sha:row.sha};
    }
    if(d.action==='list'&&exact(d,['action'])){
      return {items:db.prepare('SELECT '+columns+' FROM member_skills WHERE owner=? ORDER BY created DESC').all(owner)};
    }
    if(d.action==='read'&&validId(d.id)&&exact(d,['action','id'])){
      return compare(one('SELECT '+columns+',body FROM member_skills WHERE id=? AND owner=?',d.id,owner),owner);
    }
    if(d.action==='search'&&exact(d,['action','query'])){
      const data=await catalog.search(d.query);
      check('skills');
      return data;
    }
    const descriptor=['action','slug','publisher','version'];
    if(d.action==='inspect'&&exact(d,descriptor)){
      const data=await catalog.inspect(d);
      check('skills');
      return compare(verifyPin(data,d,owner),owner);
    }
    check('executeSkills');
    if(d.action==='request'&&exact(d,[...descriptor,'sha'])&&hashOK(d.sha)){
      const release=await catalog.inspect(d);
      check('skills','executeSkills');
      const {slug,publisher,version,sha,body}=verifyPin(release,d,owner);
      if(one('SELECT count(*) AS n FROM member_skills WHERE owner=?',owner).n>=20)fail(409,'library_full');
      const id=randomUUID();
      if(!db.prepare("INSERT OR IGNORE INTO member_skills(id,owner,slug,publisher,version,sha,body,state,created) VALUES(?,?,?,?,?,?,?,'pending',?)")
        .run(id,owner,slug,publisher,version,sha,body,Date.now()).changes)stale();
      return {id,state:'pending'};
    }
    if(!validId(d.id))fail();
    if(d.action==='install'&&exact(d,['action','id','sha'])&&hashOK(d.sha)){
      const body=one("SELECT body FROM member_skills WHERE id=? AND owner=? AND sha=? AND state='approved'",d.id,owner,d.sha)?.body;
      if(!safe(body)||digest(body)!==d.sha||!db.prepare(
        "UPDATE member_skills SET state='installed' WHERE id=? AND owner=? AND sha=? AND state='approved' AND body=?")
        .run(d.id,owner,d.sha,body).changes)stale();
      return {state:'installed'};
    }
    const hasSource=Object.hasOwn(d,'extract');
    if(d.action==='run'&&exact(d,['action','id','title','request',...(hasSource?['extract']:[])])){
      if(hasSource&&(!safe(d.extract)||!d.extract.trim()||Buffer.byteLength(d.extract)>24000))fail();
      // Both task kinds share the ACP-capable v3 broker release.
      const state=await engine.status(user);
      if(!state.acp||!jobs.projectSessions||hasSource&&!state.acpSource)fail(503,'upgrade_pending');
      check('skills','executeSkills');
      const row=guideById(db,owner,d.id);
      if(!row||digest(row.body)!==row.sha)stale();
      return submit(owner,d,{hub:row.id},hasSource?{name:'skill-input.txt',content:d.extract}:null);
    }
    fail();
  }
  function submit(owner,d,plan,file){
    if(!validId(d.request)||!safe(d.title)||!d.title.trim()||d.title.length>1500||
       /^(?:Read page|اقرأ الصفحة) https:/iu.test(d.title.trim()))fail();
    const title=d.title.trim(),review=sensitive(title);
    db.exec('BEGIN IMMEDIATE');
    try{
      const {id}=jobs.draft(owner,title,null,{requestId:'lab-'+d.request,format:'txt',file,plan,run:!review,
        studioTask:plan.acp?{specialist:'coding',sessionGroup:null}:null});
      if(plan.acp)db.prepare("INSERT OR IGNORE INTO project_tasks(id,role) VALUES(?,'coding')").run(id);
      const result=review?desk.submit(owner,id):{id};
      db.exec('COMMIT');
      return result;
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  return {admin,action,curate};
}
