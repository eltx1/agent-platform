import {runtimeFor} from './runtime-policy.mjs';
import {taskKind} from './task-routing.mjs';
import {randomUUID} from 'node:crypto';

export function jobLimit(plan,db){
  if(db?.prepare("SELECT 1 FROM sqlite_schema WHERE name='runtime_policy'").get())return runtimeFor(db,plan).parallel;
  return plan==='Business'?4:plan==='Studio'?3:plan==='Plus'?2:1;
}
export function laneSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS task_independent(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS task_lanes(
    job TEXT PRIMARY KEY REFERENCES agent_jobs(id) ON DELETE CASCADE,
    owner TEXT NOT NULL,workspace TEXT NOT NULL UNIQUE);
    CREATE INDEX IF NOT EXISTS lane_owner ON task_lanes(owner);
    CREATE TABLE IF NOT EXISTS lane_holds(
      job TEXT PRIMARY KEY,owner TEXT NOT NULL,amount INTEGER NOT NULL,expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS hold_owner ON lane_holds(owner);
    CREATE TRIGGER IF NOT EXISTS release_task_lane AFTER UPDATE OF state ON agent_jobs
      WHEN OLD.state='running' AND NEW.state<>'running' BEGIN
        DELETE FROM task_lanes WHERE job=OLD.id;
        DELETE FROM lane_holds WHERE job=OLD.id;
      END;`);
}
export function independentText(title){
  // A closed brief can work in an empty workspace. Requests for mutable
  // state or for a shared tool always take the normal exclusive path.
  title=title.normalize('NFKC').replace(/[\p{M}\u0640\p{Cf}]/gu,'').replace(/[إأآٱ]/g,'ا');
  if(taskKind(title)==='browser'||
     /\b(read|access|calendar|source|look up|research|current|now|browse|news|website|navigate|weather|live|recent|fetch|download|upload|report|google|drive|gmail|slack|notion|inbox|account|chat|memory|project|attachment|folder|documents?|emails?|files?|run|execute|based on|according to)\b|اخبار|اخر|دلوقتي|الان|النت|انترنت|بحث|طقس|جوجل|درايف|جيميل|ابعت|ارسل|تنزيل|مصدر|مصادر|مراجع|تقرير|مرفق|حساب|مشروع|ذاكرة|محادثة|شغل|حفظ|احفظ/iu.test(title))return false;
  return !/https?:|www\.|\.\w{2,5}\b|\b(browser|search|visit|open|connect|send|post|publish|latest|online|web|my|file|edit|update|delete|continue|previous|today|email|github|tools?)\b|ابحث|افتح|موقع|رابط|تصفح|عد[ّل]|احذف|امسح|ابع[تث]|انشر|ملف|كمل|السابق|النهارده|اليوم|حاليا/iu.test(title)
    && /^(?:write|draft|compute|calculate|brainstorm|generate|translate|summarize|compose|explain|describe|list|create|compare|solve|outline|design|rewrite)\b|^(?:اكتب|احسب|اقترح|ترجم|لخص|اشرح|قارن|صمم|حلل|صيغ)/iu.test(title.trim());
}
// A fresh capacity probe can shorten the long retry only for a broker
// refusal that proved execution had not started. No legacy/sparse guesses.
export const capacityRecheckMs=5000;
export function spareCapacity(c){
  return !!(c?.native===1&&c.work===1&&c.shared&&c.canStartAgent&&!c.draining&&
    c.starting===0&&c.availableMiB>=2688&&c.pressureMeasured&&c.cpuPressure===false);
}
// Only the worker calls this while holding the very same IMMEDIATE lock
// as the ordinary claim. Never bypass a queued non-independent predecessor.
export function claimLane(db,capacity,entitlement,now){
  // After the first runtime is ready, overlap up to two cold launches.
  // canStartAgent already accounts for the full pending cgroup reservation.
  // Older or sparse snapshots retain serial starts. The broker rechecks
  // memory and CPU under its own lock immediately before spawning.
  const overlap=capacity?.starting===1&&capacity.agents>0&&capacity.privateSessions===0&&
    capacity.availableMiB>=5120&&capacity.pressureMeasured&&capacity.cpuPressure===false;
  if(capacity?.lanes!==1||!capacity.shared||!capacity.canStartAgent||capacity.cpuPressure||capacity.draining||
    capacity.availableMiB<2688||(capacity.starting>0&&!overlap))return;
  const candidates=db.prepare(`SELECT q.id,q.owner,q.created,e.high FROM agent_jobs q
    JOIN task_independent i ON i.job=q.id JOIN task_estimates e ON e.job=q.id
    LEFT JOIN agent_dispatch_turn t ON t.owner=q.owner
    WHERE q.state='queued' AND (q.updated=q.created OR q.updated<=$now-10000 OR
      ($early=1 AND q.updated<=$now-${capacityRecheckMs} AND EXISTS(
        SELECT 1 FROM agent_wait w WHERE w.job=q.id AND w.reason='capacity')))
    AND EXISTS(SELECT 1 FROM agent_jobs a WHERE a.owner=q.owner AND a.state='running')
    AND NOT EXISTS(SELECT 1 FROM agent_jobs a WHERE a.owner=q.owner AND a.state='queued' AND a.rowid<q.rowid)
    AND NOT EXISTS(SELECT 1 FROM agent_jobs a LEFT JOIN task_independent x ON x.job=a.id
      WHERE a.owner=q.owner AND (a.state='running' OR (a.state='queued' AND a.rowid<q.rowid)) AND x.job IS NULL)
    AND NOT EXISTS(SELECT 1 FROM task_controls c JOIN agent_jobs j ON j.id=c.job
      WHERE j.owner=q.owner AND (j.state='running' OR j.id=q.id) AND (c.plan IS NOT NULL OR c.resumes>0))
    AND NOT EXISTS(SELECT 1 FROM agent_options WHERE job=q.id)
    AND NOT EXISTS(SELECT 1 FROM agent_specialists WHERE job=q.id)
    ORDER BY max(q.updated,coalesce(t.dispatched,0)),q.rowid`).all({now,early:+spareCapacity(capacity)});
  for(const q of candidates){
    const e=entitlement(q.owner,now),count=db.prepare("SELECT count(*) n FROM agent_jobs WHERE owner=? AND state='running'").get(q.owner).n;
    if(count>=jobLimit(e.code,db)||!e.tokens?.enabled||!e.agent)continue;
    const {laneReserve}=runtimeFor(db,e.code);
    const hold=Math.max(q.high,laneReserve);
    // If the primary is still starting, protect it from a competing chat
    // spending its balance between capacity admission and model selection.
    // Existing per-call holds are already included in tokens.remaining.
    const primary=db.prepare(`SELECT j.id,e.high FROM agent_jobs j JOIN task_estimates e ON e.job=j.id
      WHERE j.owner=? AND j.state='running'
      AND NOT EXISTS(SELECT 1 FROM task_lanes l WHERE l.job=j.id)
      AND NOT EXISTS(SELECT 1 FROM lane_holds h WHERE h.job=j.id AND h.expires>?)
      AND NOT EXISTS(SELECT 1 FROM token_calls c WHERE c.owner=j.owner AND c.channel='agent'
        AND c.id GLOB j.id||'/*' AND c.created>=j.updated)`).get(q.owner,now);
    const main=primary?Math.max(primary.high,laneReserve):0;
    if(e.tokens.remaining<hold+main)continue;
    if(primary)db.prepare('INSERT OR REPLACE INTO lane_holds VALUES(?,?,?,?)').run(primary.id,q.owner,main,now+300000);
    const workspace=randomUUID();
    db.prepare("UPDATE agent_jobs SET state='running',updated=? WHERE id=? AND state='queued'").run(now,q.id);
    db.prepare('INSERT INTO task_lanes VALUES(?,?,?)').run(q.id,q.owner,workspace);
    db.prepare('INSERT INTO lane_holds VALUES(?,?,?,?)').run(q.id,q.owner,hold,now+300000);
    return {...q,workspace,updated:now};
  }
}
