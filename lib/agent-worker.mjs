// One supervised worker for a single-instance SQLite installation. Web restarts do not own its dispatches.
import {DatabaseSync} from 'node:sqlite';
import {recordWorker,release,releasePoll} from './worker-release.mjs';
import {agentJobs} from './agent-jobs.mjs';

const {DB_PATH,AGENT_WORKER_MODE,AGENT_BROKER_URL,AGENT_BROKER_KEY}=process.env;
if(AGENT_WORKER_MODE!=='external'||!DB_PATH||(process.env.LORD_PRIVATE_BROWSER!=='1'&&(!AGENT_BROKER_URL||!AGENT_BROKER_KEY)))throw Error('Agent worker is not configured');
const db=new DatabaseSync(DB_PATH,{timeout:5000});
db.exec('PRAGMA foreign_keys=ON');
const jobs=agentJobs(db,null,{mode:'worker'});
let stopping=false,watch;
if(release&&typeof process.execve==='function'&&process.platform==='linux'){
  recordWorker(db);
  const poll=releasePoll({
    idle:()=>!stopping&&jobs.idle(),
    close(){
      if(stopping||!jobs.idle())return false;
      stopping=true;
      clearInterval(watch);
      // No active dispatch or outstanding poll, so the timer is disarmed
      // synchronously and there is no work left to drain.
      void jobs.stop();
      db.close();
      return true;
    }
  });
  watch=setInterval(()=>poll().catch(()=>{
    console.error('Worker release switch failed, deferring to supervisor');
    process.exitCode=1;
  }),5000);
  watch.unref();
}
async function stop() {
  if(stopping)return;
  stopping=true;
  clearInterval(watch);
  await jobs.stop();
  db.close();
}
process.on('SIGTERM',stop);
process.on('SIGINT',stop);
