import {appProviders} from './app-connections.mjs';
import {evidence} from '../public/research-evidence.js';
import {randomUUID} from 'node:crypto';
import {validatePlan,profiles} from './task-controls.mjs';
import {rankMemory,research,researchHost,pagePassages} from './work-research.mjs';
import {recall} from './memory-search.mjs';
import {lookup} from './web-lookup.mjs';
import {sensitive} from './studio.mjs';
import {runtimeFor} from './runtime-policy.mjs';
import {membershipFor} from './platform.mjs';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
export function workTools(db,{jobs,desk,engine,accounts,repository,measure,braveKey=()=>process.env.BRAVE_SEARCH_API_KEY}){
  const previews=new Map();
  // Keep only requests in flight. A provider refusal invalidates outstanding
  // reads as well as the prior preview, even across sessions of the same owner.
  const reading=new Set();
  function invalidate(owner,provider){
    for(const [id,x] of previews)if(x.owner===owner&&(x.provider||x.source)===provider)previews.delete(id);
    for(const r of reading)if(r.owner===owner&&r.provider===provider)r.stale=true;
  }
  function preview(owner,session,source,data){
    for(const [id,item] of previews)if(item.until<Date.now()||item.owner===owner)previews.delete(id);
    if(previews.size>=300)fail(429,'busy');
    const ticket=randomUUID();
    previews.set(ticket,{owner,session,source,data,until:Date.now()+600000});
    return {...data,ticket};
  }
  async function action(user,session,d,valid){
    const owner=user.id,can=k=>engine.canUse(owner,k);
    const check=k=>{if(!valid()||!can(k))fail(403,'forbidden')};
    if(d.action==='recall'||d.action==='recall.verify')return recall(db,user,d,{desk,engine},valid);
    if(d.action==='memory'){
      check('memory');
      if(d.project){
        if(typeof d.project!=='string')fail();
        const p=db.prepare('SELECT memory FROM projects WHERE id=? AND owner=?').get(d.project,owner);
        if(!p)fail(404,'not_found');
        return {matches:rankMemory(d.query,p.memory)};
      }
      const m=await engine.request(user,{role:d.role,action:'memory.search',query:d.query},'memory',valid);
      return {matches:rankMemory(d.query,m.note,m.related)};
    }
    if(d.action==='lookup')return lookup(db,engine,user,d,valid);
    if(d.action==='enrich'||d.action==='passage'){
      check('research');check('webSearch');
      const x=previews.get(d.ticket);
      if(!x||x.owner!==owner||x.session!==session||x.source!=='research'||x.until<Date.now())fail(409,'stale');
      const entry=Number.isSafeInteger(d.index)&&x.data.items[d.index];
      if(!entry)fail();
      x.pages??=new Map();
      let page=x.pages.get(d.index),part=d.part;
      if(d.action==='enrich'){
        if(!page){
          const r=await lookup(db,engine,user,{action:'lookup',mode:'fetch',query:entry.url},valid);
          if(previews.get(d.ticket)!==x||x.until<=Date.now())fail(409,'stale');
          if(r.url!==entry.url||typeof r.text!=='string'||!r.text.trim())fail(503,'no_sources');
          page={...pagePassages(r.text,x.question),truncated:r.truncated===true};
          x.pages.set(d.index,page);
        }
        part=page.best;
      }
      if(!page||!Number.isSafeInteger(part)||!page.passages[part])fail();
      entry.text=page.passages[part];entry.fetched=true;
      delete entry.kind;
      x.revision++;
      return {text:entry.text,part,total:page.passages.length,truncated:page.truncated,revision:x.revision};
    }
    if(d.action==='research'){
      check('research');check('webSearch');
      const state=await engine.status(user);
      if(!state.work)fail(503,'upgrade_pending');
      engine.authorizeResearch(user,true);
      const allowMetered=()=>engine.allowsMeteredResearch?.(user)===true;
      const data=await research(d,(query,angles)=>engine.request(user,{action:'research.search',role:'research',query,
        ...(angles?.length?{angles}:{})},'webSearch',valid),
        {allowed:()=>valid()&&engine.authorizeResearch(user),measure,nativeBatch:state.researchBatch===true,
          key:allowMetered()?braveKey():undefined,allowMetered});
      check('research');check('webSearch');
      const result=preview(owner,session,'research',{...data,revision:0});
      Object.assign(previews.get(result.ticket),{question:d.query,revision:0,deep:d.deep===true});
      return result;
    }
    if(d.action!=='run'){
      const source=appProviders.includes(d.provider)?'connections':d.provider;
      if(!appProviders.includes(d.provider)&&!['github','drive','gmail'].includes(d.provider))fail();
      if(d.action!=='disconnect')check(source);
      const read=['verify','read','list','browse','snapshot'].includes(d.action);
      const pending={owner,provider:d.provider,stale:false};
      if(read)reading.add(pending);
      let data;
      try{
        data=await accounts.action(owner,session,d,()=>!pending.stale&&valid()&&can(source));
        if(pending.stale)fail(409,'stale');
      }catch(e){
        if(pending.stale){
          if(e.code==='conflict')throw e;
          fail(409,'stale');
        }
        if(read&&(d.action==='verify'||['reconnect','identity','access_denied'].includes(e.code)))invalidate(owner,d.provider);
        throw e;
      }finally{if(read)reading.delete(pending)}
      if(['disconnect','confirm','authorize'].includes(d.action)){
        invalidate(owner,d.provider);
        return data;
      }
      check(source);
      if(!data.content)return data;
      const out=preview(owner,session,source,data);
      previews.get(out.ticket).provider=d.provider;
      return out;
    }
    if(typeof d.title!=='string'||!d.title.trim()||d.title.length>1500||typeof d.request!=='string'||!/^[-\w]{8,48}$/.test(d.request))fail();
    if(!['platform',...profiles].includes(d.role))fail();
    const state=await engine.status(user);
    if(!state.work||!jobs.projectSessions)fail(503,'upgrade_pending');
    if(!valid())fail(403,'forbidden');
    const {role,team=[],skill}=d;
    if(role!=='platform')check(role);
    const x=d.ticket?previews.get(d.ticket):null;
    if(d.ticket&&(!x||x.owner!==owner||x.session!==session||x.until<Date.now()))fail(409,'stale');
    if(x?.source==='connections'&&(team.length||skill||role!=='platform'))fail(403,'forbidden');
    const plan={team,skill,source:x?.source};
    if(d.parts!==undefined){
      if(!state.parallelTeam)fail(503,'upgrade_pending');
      plan.parts=d.parts;
      validatePlan(plan,role,can);
      // A part can narrow the analysis only. No additional action may be
      // tucked into the focus text outside the reviewed common brief.
      if(plan.parts.some(p=>sensitive(p.focus)))fail(400,'invalid');
    }
    let scope;
    if(d.repository!==undefined){
      if(!state.repository||!repository)fail(503,'upgrade_pending');
      if(role!=='coding'||team.length||skill||x)fail();
      const allowed=()=>valid()&&can('coding')&&can('github');
      scope=await repository.bind(owner,d.repository,allowed);
      check('coding');check('github');
      plan.source='github';plan.repository=scope.repo;plan.revision=scope.base;
    }
    validatePlan(plan,role,can);
    if(!team.length&&!skill&&!x&&!scope)fail();
    let file;
    if(x?.source==='research'){
      check('research');
      if(d.revision!==undefined&&x.revision!==d.revision)fail(409,'stale');
      const rows=x.data.items;
      if(!Array.isArray(d.selected)||d.selected.some(i=>!Number.isInteger(i)||!rows[i]))fail();
      const chosen=rows.filter((_,i)=>d.selected.includes(i));
      if(new Set(chosen.map(r=>researchHost(new URL(r.url).hostname))).size<2)fail(400,'two_sources');
      if(chosen.length>12)fail(413,'too_large');
      let prepared;
      try{prepared=evidence(chosen,d.paper)}catch{fail()}
      plan.sources=prepared.items.map(({title,url,date,page,fetched})=>({title,url,date,checked:x.data.checked,...(page?{page}:{}),...(fetched?{fetched:true}:{})}));
      file={name:'sources.json',content:prepared.content};
    }else if(x)file={name:x.data.name,content:x.data.content};
    if(file){
      const configured=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='runtime_policy'").get();
      const budget=runtimeFor(db,configured?membershipFor(db,owner).code:'').contextBytes;
      if(Buffer.byteLength(file.content)>budget)fail(413,'too_large');
    }
    const title=d.title.trim(),review=sensitive(title);
    if(/^(?:Read page|اقرأ الصفحة) https:/iu.test(title))fail();
    db.exec('BEGIN IMMEDIATE');
    try{
      const {id}=jobs.draft(owner,title,null,{requestId:'work-'+d.request,format:'txt',file,plan,run:!review,
        studioTask:role==='platform'?null:{specialist:role,sessionGroup:null}});
      if(role!=='platform')db.prepare('INSERT OR IGNORE INTO project_tasks(id,role) VALUES(?,?)').run(id,role);
      if(scope)repository.attach(owner,id,scope);
      const result=review?desk.submit(owner,id):{id};
      db.exec('COMMIT');
      return result;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function expire(){
    accounts.expire();
    for(const [id,x] of previews)if(x.until<=Date.now())previews.delete(id);
  }
  function canPrepareReport(owner,session,ticket){
    const x=previews.get(ticket);
    return !!x&&x.session===session&&x.owner===owner&&x.source==='research'&&x.deep&&
      x.until>Date.now()&&x.data.items.length>=2;
  }
  return {action,expire,canPrepareReport};
}
