import {readlinkSync,realpathSync} from 'node:fs';
import {dirname} from 'node:path';

const root='/srv/agent-platform/releases';
const valid=value=>typeof value==='string'&&/^[0-9a-f]{40}$/.test(value);
const folder=dirname(import.meta.dirname);
export const release=folder.startsWith(root+'/')&&valid(folder.slice(root.length+1))?folder.slice(root.length+1):null;

// Report a worker version only from the process that actually loaded it.
// A healthy web process or a changed symlink alone proves nothing about it.
export function recordWorker(db,revision=release){
  if(!valid(revision))return;
  db.exec('CREATE TABLE IF NOT EXISTS worker_release(id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL)');
  db.prepare('INSERT OR REPLACE INTO worker_release VALUES(1,?)').run(revision);
}
export function releaseBuild(db,revision=release,now=Date.now()){
  if(!valid(revision))return;
  const result={web:revision};
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='worker_release'").get())return result;
  const row=db.prepare('SELECT revision,seen FROM worker_release JOIN operation_heartbeat USING(id) WHERE id=1').get();
  return row&&valid(row.revision)&&row.seen<=now&&now-row.seen<15000?
    {...result,worker:row.revision,aligned:row.revision===revision}:result;
}

export function serviceBuild(db,revision=release,now=Date.now()){
  const build=releaseBuild(db,revision,now);
  if(!build)return;
  const web=build.web.slice(0,10);
  return build.worker?{web,worker:build.worker.slice(0,10),aligned:build.aligned}:{web};
}

function current(root){
  const rev=readlinkSync(root+'/current');
  if(valid(rev)&&realpathSync(root+'/current')===root+'/'+rev)return rev;
}
async function healthy(target){
  const r=await fetch('http://127.0.0.1:24417/health',{redirect:'error',signal:AbortSignal.timeout(2000)});
  return r.ok&&(await r.json()).status==='ok'&&r.headers.get('x-lord-release')===target;
}
function replace(root,target){
  // Reuse the same supervised PID, credentials and sandbox. No shell,
  // service manager access or second worker. The link can move again.
  process.chdir(root+'/'+target);
  process.execve(process.execPath,[process.execPath,'lib/agent-worker.mjs'],process.env);
}

// The host controller leaves the broker and worker alone for application-only
// releases. Follow the tested web build only after it has settled. A rollback,
// failed readiness check or an in-flight dispatch leaves the old worker alone.
export function releasePoll({idle,close,loaded=release,rootPath=root,read=()=>current(rootPath),check=healthy,swap=target=>replace(rootPath,target),now=Date.now}){
  let pending,since,busy=false;
  return async()=>{
    if(busy||!valid(loaded))return;
    busy=true;
    let retiring=false;
    try{
      const next=read();
      if(!valid(next)||next===loaded){pending=null;return}
      if(next!==pending){pending=next;since=now();return}
      if(now()-since<30000||!idle()||!await check(next)||!idle()||read()!==next)return;
      // No await between the last idle check and closing admission.
      if(!close())return;
      retiring=true;
      swap(next);
    }catch(e){
      pending=null;
      if(retiring)throw e;
    }finally{busy=false}
  };
}

// Independent origin check. A match here never certifies the public edge or
// the GitHub staging ref. Read the selected host target on both sides of I/O.
export function hostReleaseProbe(db,{loaded=release,read=()=>current(root),check=healthy,now=Date.now}={}){
  let latest=null,busy=false;
  async function poll(){
    if(busy||!valid(loaded))return;
    busy=true;
    let state='unavailable',selected=null;
    try{
      const desired=read();
      if(!valid(desired))return;
      selected=desired;
      if(desired!==loaded){state='web-pending';return}
      if(!await check(loaded)){state='health-failed';return}
      if(read()!==desired){state='changed';return}
      const build=releaseBuild(db,loaded,now());
      state=build?.aligned===true?'aligned':build?.worker?'worker-pending':'no-heartbeat';
    }catch{state='unavailable'}
    finally{
      latest={state,selected,checkedAt:now()};
      busy=false;
    }
  }
  function status(){
    if(!latest)return;
    const time=now();
    if(time<latest.checkedAt||time-latest.checkedAt>30000)return {...latest,state:'stale'};
    if(latest.state==='aligned'){
      try{
        if(read()!==loaded)return {...latest,state:'changed'};
        if(!releaseBuild(db,loaded,time)?.aligned)return {...latest,state:'worker-pending'};
      }catch{return {...latest,state:'unavailable'}}
    }
    return latest;
  }
  return {poll,status};
}
