// A question is a metered, tool-free, temporary chat. Derive all progress
// from the authenticated job, never a submitted title, tool call or transcript.
const events=new Set(['task-review','page-review','page-released','page-read','page-analysis',
  'agent-request','agent-response','browser-tab-open','browser-tab-loaded','browser-read','browser-review',
  'browser-released','browser-blocked','repository-list','repository-read','repository-stage',
  'repository-restore','approved','declined','expired']);
export function taskQuestion(db,access,owner,ref,now=Date.now()){
  if(!ref||typeof ref.id!=='string'||ref.id.length>64||!Number.isSafeInteger(ref.attempt)||
    Object.keys(ref).some(k=>!['id','attempt'].includes(k)))throw Object.assign(Error('invalid'),{status:400,code:'invalid'});
  const {id,attempt}=ref;
  const read=db.prepare(`SELECT j.state FROM agent_jobs j JOIN task_controls c ON c.job=j.id
    WHERE j.id=? AND j.owner=? AND c.attempt=? AND c.pending IS NULL
    AND j.state IN ('running','paused','complete','uncertain')`);
  const status=()=>read.get(id,owner,attempt)?.state;
  const state=status();
  if(!state)throw Object.assign(Error('conflict'),{status:409,code:'conflict'});
  const recent=access.activity(owner,id).filter(e=>events.has(e.kind)&&e.created>=attempt&&e.created<=now)
    .slice(-12).map(e=>e.kind);
  const facts={state,approvalPending:!!access.pending(owner,id),recent};
  return {valid:()=>!!status(),instruction:'Answer a question about this task in the language of the question, in 1–3 short sentences. Only explain the status snapshot taken at question time. You cannot see task contents or take actions. Never approve, resume, redirect, or imply a tool ran without evidence. If the snapshot is insufficient, say so. A blank tab is not a page read. Snapshot '+JSON.stringify(facts)};
}
