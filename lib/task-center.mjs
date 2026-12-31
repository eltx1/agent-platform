// A notification is a projection of the latest state, not a second copy of
// the brief, browser prompt or approval detail. Read receipts stay per owner.
const reject=()=>{throw Object.assign(Error('invalid'),{status:400,code:'invalid'})};
const noticeLifetime=30*86400000;
const views={
  all:'1',active:"state IN ('running','queued')",paused:"state IN ('paused','uncertain')",
  complete:"state='complete'",draft:"state='draft'",alerts:'notice IS NOT NULL',
  approvals:'review IS NOT NULL',verified:'verified=1',
  attention:"review IS NOT NULL OR state IN ('failed','paused','uncertain')",
  failed:"state='failed'",reminders:'reminderAt IS NOT NULL',unread:'unread=1'
};
export function taskCenter(db,clock=Date.now){
  db.exec(`CREATE TABLE IF NOT EXISTS task_notice_reads(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE, notice TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_notice_reminders(
      job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE, notice TEXT NOT NULL, due INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS task_open_reviews ON task_reviews(owner,job,expires) WHERE state='pending';
    CREATE INDEX IF NOT EXISTS task_recent_notifications ON agent_jobs(owner,updated DESC);`);
  // Older databases can serve the center during a rolling update. Publish
  // only lane categories, never a workspace key or a raw broker reason.
  const hasLanes=db.prepare(`SELECT count(*) n FROM sqlite_schema WHERE type='table'
    AND name IN ('agent_wait','task_lanes','task_independent')`).get().n===3;
  const lane=`, CASE
    WHEN p.state='running' AND EXISTS(SELECT 1 FROM task_lanes l WHERE l.job=p.id AND l.owner=$owner) THEN 'independent'
    WHEN p.state='running' THEN 'primary'
    WHEN EXISTS(SELECT 1 FROM agent_wait w WHERE w.job=p.id AND w.reason='privacy-wait') THEN 'privacy'
    WHEN EXISTS(SELECT 1 FROM agent_wait w WHERE w.job=p.id AND w.reason='capacity') THEN 'capacity'
    WHEN EXISTS(SELECT 1 FROM task_independent i WHERE i.job=p.id) THEN 'text'
    ELSE 'shared' END AS lane`;
  const verified=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='agent_verification'").get()
    ?`j.state='complete' AND EXISTS(SELECT 1 FROM agent_verification v WHERE v.job=j.id
        AND CASE WHEN json_valid(v.report) THEN json_type(v.report,'$.passed')='true' ELSE 0 END)`:'0';
  const pending=`SELECT job,id,kind,created,expires,row_number() OVER (PARTITION BY job ORDER BY created DESC,id DESC) pos
    FROM task_reviews WHERE owner=$owner AND state='pending' AND expires>$now`;
  // A due reminder can bring back an already read intervention. Only the
  // matching event sleeps. A decision or a newer state is always independent.
  const unread=`CASE WHEN m.due IS NOT NULL THEN m.due<=$now
    ELSE n.notice IS NOT NULL AND r.notice IS NOT n.notice END`;
  const receiptsJoin=`LEFT JOIN task_notice_reads r ON r.job=n.id
    LEFT JOIN task_notice_reminders m ON m.job=n.id AND m.notice=n.notice`;
  const source=`WITH pending AS (${pending}),
    states AS (SELECT w.id,w.created,w.title,coalesce(j.state,'draft') state,
      p.kind review,p.expires reviewExpires,coalesce(p.created,j.updated,w.created) stamp,
      (${verified}) verified,coalesce(-p.expires,0) deadline,
      CASE WHEN p.id IS NOT NULL THEN 'review.'||p.id
        WHEN j.state IN ('complete','paused','uncertain','failed') AND j.updated >= $now-${noticeLifetime} THEN j.state||'.'||j.updated END notice
      FROM work w LEFT JOIN agent_jobs j ON j.id=w.id AND j.owner=w.user
      LEFT JOIN pending p ON p.job=w.id AND p.pos=1
      WHERE w.user=$owner AND w.mode='agent'),
    events AS (SELECT n.*,m.due reminderAt,${unread} unread FROM states n ${receiptsJoin})`;
  const badge=db.prepare(`WITH pending AS (${pending}), recent AS (
    SELECT id, state||'.'||updated notice,NULL expires FROM agent_jobs j
      WHERE owner=$owner AND updated >= $since AND state IN ('complete','paused','uncertain','failed')
      AND NOT EXISTS (SELECT 1 FROM pending p WHERE p.job=j.id)
    UNION ALL SELECT job,'review.'||id,expires FROM pending WHERE pos=1)
    SELECT count(*) FILTER (WHERE ${unread}) unread,
      count(*) FILTER (WHERE (${unread}) AND n.notice NOT LIKE 'complete.%') interventions,
      min(m.due-$now) FILTER (WHERE m.due>$now) reminderIn,
      count(n.expires) approvals,min(n.expires) nextDeadline
      FROM recent n JOIN work w ON w.id=n.id AND w.user=$owner AND w.mode='agent'
      ${receiptsJoin}`);
  const remind=db.prepare(source+` INSERT INTO task_notice_reminders(job,notice,due)
    SELECT id,notice,$due FROM events WHERE id=$id AND notice=$notice AND reminderAt IS $previous
      AND review IS NULL AND state IN ('paused','uncertain','failed') AND $due < stamp+${noticeLifetime}
    ON CONFLICT(job) DO UPDATE SET notice=excluded.notice,due=excluded.due`);
  const clearReminder=db.prepare(source+` DELETE FROM task_notice_reminders
    WHERE job=$id AND notice=$notice AND due=$previous AND EXISTS (
      SELECT 1 FROM events WHERE id=$id AND notice=$notice AND reminderAt=$previous)`);
  const mark=db.prepare(source+` INSERT OR REPLACE INTO task_notice_reads(job,notice)
    SELECT id,notice FROM events WHERE id=$id AND notice=$notice`);
  // Acknowledging a page never affects a pending approval or a newer event.
  const readPage=db.prepare(source+` INSERT OR IGNORE INTO task_notice_reads(job,notice)
    SELECT e.id,e.notice FROM events e JOIN json_each($receipts) batch
      ON e.id=batch.value->>'$.id' AND e.notice=batch.value->>'$.notice'
    WHERE e.review IS NULL AND e.state='complete'
    ON CONFLICT(job) DO UPDATE SET notice=excluded.notice WHERE task_notice_reads.notice<>excluded.notice`);
  return (owner,{view='all',term='',before=null,id,notice,receipts,minutes,reminderAt=null,beforeDue=null}={})=>{
    const now=clock(),args={owner,now};
    if(view==='badge')return badge.get({...args,since:now-noticeLifetime});
    if(view==='seen-completed'){
      if(!Array.isArray(receipts)||!receipts.length||receipts.length>20||
        receipts.some(r=>!r||typeof r.id!=='string'||r.id.length>64||typeof r.notice!=='string'||r.notice.length>96))reject();
      const batch=receipts.map(({id,notice})=>({id,notice}));
      return {read:readPage.run({...args,receipts:JSON.stringify(batch)}).changes};
    }
    if(['seen','remind','cancel-reminder'].includes(view)){
      if(typeof id!=='string'||id.length>64||typeof notice!=='string'||notice.length>96||
        reminderAt!==null&&!Number.isSafeInteger(reminderAt))reject();
      const event={...args,id,notice},target={...event,previous:reminderAt};
      if(view==='remind'){
        if(!Number.isSafeInteger(minutes)||minutes<1||minutes>=noticeLifetime/60000)reject();
        const due=now+minutes*60000;
        return {scheduled:remind.run({...target,due}).changes===1?due:null};
      }
      if(view==='cancel-reminder'){
        if(reminderAt===null)reject();
        return {cancelled:clearReminder.run(target).changes===1};
      }
      // A late acknowledgement cannot mark a later intervention as read
      // or cancel a reminder set after the member opened the list.
      const read=mark.run(event).changes===1;
      if(read&&reminderAt!==null&&reminderAt<=now)clearReminder.run(target);
      return {read};
    }
    if(typeof view!=='string'||!Object.hasOwn(views,view)||typeof term!=='string'||term.length>128||
      before!==null&&(typeof before!=='string'||before.length>64)||
      beforeDue!==null&&(view!=='reminders'||!before||!Number.isSafeInteger(beforeDue)||beforeDue<=0))reject();
    const sort=view==='reminders'?'-reminderAt':['alerts','unread','approvals','attention','failed'].includes(view)?'stamp':'created';
    // Approval requests remain visible even after their notification has
    // been opened. Rank these above other unfinished work across pages.
    const urgent=view==='attention'||view==='approvals';
    const rank=urgent?'review IS NOT NULL':'0';
    const priority=urgent?'priority DESC,deadline DESC,':'';
    // Resolve the cursor on all owned rows. A receipt opened in a second
    // tab may have just left the unread filter while paging here.
    const boundary=urgent?'review IS NOT NULL,deadline,':'';
    // Retain the original deadline for a reminder edited or dismissed in
    // another tab. Its job must still belong to this owner.
    const cursorSort=beforeDue===null?sort:'-$beforeDue';
    const rows=db.prepare(source+`, page AS (
      SELECT *,${rank} priority FROM events WHERE (${views[view]}) AND ($term='' OR instr(lower(title),lower($term))>0)
        AND ($cursor IS NULL OR (${boundary}${sort},id)<(SELECT ${boundary}${cursorSort},id FROM events WHERE id=$cursor))
      ORDER BY ${priority}${sort} DESC,id DESC LIMIT 21)
      SELECT p.id,p.created,p.title,p.state,p.review,p.reviewExpires,p.verified,p.stamp,p.notice,p.unread,p.reminderAt,
        CASE WHEN p.review IS NULL AND p.notice IS NOT NULL AND p.state IN ('paused','uncertain','failed')
          THEN max(0,CAST((p.stamp+${noticeLifetime}-1-$now)/60000 AS INTEGER)) END reminderMinutes
        ${view==='active'&&hasLanes?lane:''} FROM page p
      ORDER BY ${priority}${sort} DESC,p.id DESC`).all({...args,term:term.trim(),cursor:before,...(beforeDue===null?{}:{beforeDue})});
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
    CREATE TABLE IF NOT EXISTS task_command_layout(
      execution INTEGER PRIMARY KEY REFERENCES task_command_events(id) ON DELETE CASCADE,
      sourceLines INTEGER NOT NULL CHECK(sourceLines BETWEEN 1 AND 12000),
      testLines INTEGER NOT NULL CHECK(testLines BETWEEN 1 AND 3001),
      errorLine INTEGER CHECK(errorLine BETWEEN 1 AND 12000));
    CREATE TABLE IF NOT EXISTS task_command_summary(
      execution INTEGER PRIMARY KEY REFERENCES task_command_events(id) ON DELETE CASCADE,
      diagnostic TEXT, assertions INTEGER CHECK(assertions BETWEEN 0 AND 400))`);
  const start=db.prepare(`INSERT INTO task_command_events(job,attempt,started,state)
    SELECT id,updated,?,'running' FROM agent_jobs WHERE id=? AND owner=? AND updated=? AND state='running'`);
  const finish=db.prepare("UPDATE task_command_events SET ended=?,state=? WHERE id=? AND job=? AND attempt=? AND ended IS NULL");
  const summarize=db.prepare('INSERT INTO task_command_summary(execution,diagnostic,assertions) VALUES(?,?,?)');
  const layout=db.prepare('INSERT INTO task_command_layout(execution,sourceLines,testLines) VALUES(?,?,?)');
  const locate=db.prepare('UPDATE task_command_layout SET errorLine=? WHERE execution=?');
  const list=db.prepare(`SELECT e.started,e.ended,'Python 3' language,s.diagnostic,s.assertions,
    l.sourceLines,l.testLines,
    CASE WHEN l.errorLine<=l.sourceLines THEN l.errorLine END sourceErrorLine,
    CASE WHEN l.errorLine>l.sourceLines+1 THEN l.errorLine-l.sourceLines-1 END testErrorLine,
    CASE WHEN e.ended IS NULL AND (j.state!='running' OR j.updated!=e.attempt) THEN 'unconfirmed' ELSE e.state END state
    FROM task_command_events e JOIN agent_jobs j ON j.id=e.job LEFT JOIN task_command_summary s ON s.execution=e.id
    LEFT JOIN task_command_layout l ON l.execution=e.id WHERE j.owner=? AND j.id=? ORDER BY e.id DESC LIMIT 20`);
  return {
    list:(owner,id)=>list.all(owner,id).reverse(),
    start({id,owner,updated},{sourceLines,testLines}={}){
      let receipt;
      const valid=Number.isSafeInteger(sourceLines)&&sourceLines>0&&sourceLines<=12000&&
        Number.isSafeInteger(testLines)&&testLines>0&&testLines<=3001;
      try{
        receipt=start.run(Date.now(),id,owner,updated);
        if(valid&&receipt.changes)layout.run(receipt.lastInsertRowid,sourceLines,testLines);
      }catch{}
      return (state,diagnostics={})=>{
        if(!receipt?.changes)return;
        try{
          const outcome=['done','error','timeout','limit','output_limit'].includes(state)?state:'unconfirmed';
          const execution=receipt.lastInsertRowid;
          if(!finish.run(Date.now(),outcome,execution,id,updated).changes)return;
          const n=diagnostics.assertions;
          const kind=pythonDiagnostic(outcome,diagnostics);
          summarize.run(execution,kind,Number.isSafeInteger(n)&&n>=0&&n<=400?n:null);
          // A traceback can be forged by a program. Keep only a bounded
          // location hint for a known exception, never its text or path.
          if(valid&&kind?.endsWith('Error')&&typeof diagnostics.output==='string'){
            const lines=diagnostics.output.slice(-16000).matchAll(/^  File "<cell>", line ([1-9]\d{0,4})(?:, in [^\n]*)?$/gm);
            const line=Number(Array.from(lines).at(-1)?.[1]);
            if(line<=sourceLines+1+testLines&&line!==sourceLines+1&&line<=12000)
              locate.run(line,execution);
          }
        }catch{}
      };
    }
  };
}
