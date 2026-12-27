// A notification is a projection of the latest state, not a second copy of
// the brief, browser prompt or approval detail. Read receipts stay per owner.
const reject=()=>{throw Object.assign(Error('invalid'),{status:400,code:'invalid'})};
const views={
  all:'1',active:"state IN ('running','queued')",paused:"state IN ('paused','uncertain')",
  complete:"state='complete'",draft:"state='draft'",alerts:'notice IS NOT NULL'
};
export function taskCenter(db,clock=Date.now){
  db.exec(`CREATE TABLE IF NOT EXISTS task_notice_reads(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE, notice TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS task_open_reviews ON task_reviews(owner,job,expires) WHERE state='pending';
    CREATE INDEX IF NOT EXISTS task_recent_notifications ON agent_jobs(owner,updated DESC);`);
  const pending=`SELECT job,id,kind,created,row_number() OVER (PARTITION BY job ORDER BY created DESC,id DESC) pos
    FROM task_reviews WHERE owner=$owner AND state='pending' AND expires>$now`;
  const source=`WITH pending AS (${pending}),
    events AS (SELECT w.id,w.created,w.title,coalesce(j.state,'draft') state,
      p.kind review,coalesce(p.created,j.updated,w.created) stamp,
      CASE WHEN p.id IS NOT NULL THEN 'review.'||p.id
        WHEN j.state IN ('complete','paused','uncertain','failed') AND j.updated >= $now-2592000000 THEN j.state||'.'||j.updated END notice
      FROM work w LEFT JOIN agent_jobs j ON j.id=w.id AND j.owner=w.user
      LEFT JOIN pending p ON p.job=w.id AND p.pos=1
      WHERE w.user=$owner AND w.mode='agent')`;
  const badge=db.prepare(`WITH pending AS (${pending}), recent AS (
    SELECT id, state||'.'||updated notice FROM agent_jobs j
      WHERE owner=$owner AND updated >= $since AND state IN ('complete','paused','uncertain','failed')
      AND NOT EXISTS (SELECT 1 FROM pending p WHERE p.job=j.id)
    UNION ALL SELECT job,'review.'||id FROM pending WHERE pos=1)
    SELECT count(*) unread FROM recent n JOIN work w ON w.id=n.id AND w.user=$owner AND w.mode='agent'
      LEFT JOIN task_notice_reads r ON r.job=n.id WHERE r.notice IS NOT n.notice`);
  const mark=db.prepare(source+` INSERT OR REPLACE INTO task_notice_reads(job,notice)
    SELECT id,notice FROM events WHERE id=$id AND notice=$notice`);
  return (owner,{view='all',term='',before=null,id,notice}={})=>{
    const now=clock(),args={owner,now};
    if(view==='badge')return badge.get({...args,since:now-30*86400000});
    if(view==='seen'){
      if(typeof id!=='string'||id.length>64||typeof notice!=='string'||notice.length>96)reject();
      // A late acknowledgement cannot mark a later intervention as read.
      return {read:mark.run({...args,id,notice}).changes===1};
    }
    if(typeof view!=='string'||!Object.hasOwn(views,view)||typeof term!=='string'||term.length>128||
      before!==null&&(typeof before!=='string'||before.length>64))reject();
    const sort=view==='alerts'?'stamp':'created';
    const rows=db.prepare(source+`, page AS (
      SELECT * FROM events WHERE ${views[view]} AND ($term='' OR instr(lower(title),lower($term))>0)
        AND ($cursor IS NULL OR (${sort},id)<(SELECT ${sort},id FROM events WHERE id=$cursor))
      ORDER BY ${sort} DESC,id DESC LIMIT 21)
      SELECT p.*,p.notice IS NOT NULL AND r.notice IS NOT p.notice unread FROM page p
      LEFT JOIN task_notice_reads r ON p.id=r.job ORDER BY p.${sort} DESC,p.id DESC`).all({...args,term:term.trim(),cursor:before});
    return {items:rows.slice(0,20),next:rows.length>20?rows[19].id:null};
  };
}

// Never persist a script, stdout, exception message, command arguments or credentials.
// A traceback label is a diagnostic hint from the sandbox, never evidence of
// success. Unknown exception names and every message are discarded.
export function pythonDiagnostic(state,{output='',markerMissing=false}={}){
  if(state==='done')return 'completion-marker';
  if(state!=='error')return null;
  if(markerMissing)return 'missing-marker';
  const last=typeof output==='string'?output.trimEnd().split('\n').at(-1):'';
  return /^(AssertionError|TypeError|ValueError|IndexError|KeyError|ZeroDivisionError|SyntaxError|IndentationError|NameError|ImportError|ModuleNotFoundError|AttributeError|RecursionError|MemoryError|PermissionError|FileNotFoundError)(?::|$)/.exec(last)?.[1]||'execution-error';
}

// One bounded, typed status record per verification cell.
export function taskExecutions(db){
  db.exec(`CREATE TABLE IF NOT EXISTS task_command_events(
    id INTEGER PRIMARY KEY,job TEXT NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE,
    attempt INTEGER NOT NULL, started INTEGER NOT NULL, ended INTEGER, state TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS task_commands_by_job ON task_command_events(job,id DESC);
    CREATE TABLE IF NOT EXISTS task_command_summary(
      execution INTEGER PRIMARY KEY REFERENCES task_command_events(id) ON DELETE CASCADE,
      diagnostic TEXT, assertions INTEGER CHECK(assertions BETWEEN 0 AND 400))`);
  const start=db.prepare(`INSERT INTO task_command_events(job,attempt,started,state)
    SELECT id,updated,?,'running' FROM agent_jobs WHERE id=? AND owner=? AND updated=? AND state='running'`);
  const finish=db.prepare("UPDATE task_command_events SET ended=?,state=? WHERE id=? AND job=? AND attempt=? AND ended IS NULL");
  const summarize=db.prepare('INSERT INTO task_command_summary(execution,diagnostic,assertions) VALUES(?,?,?)');
  const list=db.prepare(`SELECT e.started,e.ended,'Python 3' language,s.diagnostic,s.assertions,
    CASE WHEN e.ended IS NULL AND (j.state!='running' OR j.updated!=e.attempt) THEN 'unconfirmed' ELSE e.state END state
    FROM task_command_events e JOIN agent_jobs j ON j.id=e.job LEFT JOIN task_command_summary s ON s.execution=e.id WHERE j.owner=? AND j.id=? ORDER BY e.id DESC LIMIT 20`);
  return {
    list:(owner,id)=>list.all(owner,id).reverse(),
    start({id,owner,updated}){
      let receipt;
      try{receipt=start.run(Date.now(),id,owner,updated)}catch{}
      return (state,diagnostics={})=>{
        if(!receipt?.changes)return;
        try{
          const outcome=['done','error','timeout','limit','output_limit'].includes(state)?state:'unconfirmed';
          const execution=receipt.lastInsertRowid;
          if(!finish.run(Date.now(),outcome,execution,id,updated).changes)return;
          const n=diagnostics.assertions;
          summarize.run(execution,pythonDiagnostic(outcome,diagnostics),Number.isSafeInteger(n)&&n>=0&&n<=400?n:null);
        }catch{}
      };
    }
  };
}
