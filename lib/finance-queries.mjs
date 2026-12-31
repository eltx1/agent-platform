// Shared read-only queries for the admin finance report and operating summary.
// Preserve identical attribution, gap and time-window rules on both paths.
import {priceEvidenceSQL} from './price-evidence.mjs';

const tables=(db,name)=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const jobKey="CASE WHEN instr(e.work,'/') THEN substr(e.work,1,instr(e.work,'/')-1) ELSE e.work END";
// The date of the immutable ledger entry determines its month. Fallback
// evidence never becomes a billed cost. An orphan token receipt belongs
// only to its admission month and is suppressed by any matching ledger row.
function events(db){
  const {joins,cost,residual,omniSource,omniModel,quote,tariff,tariffId,resolved,fingerprint,cached,blocked}=priceEvidenceSQL(db);
  const pending="CASE WHEN c.status='held' THEN 'held' WHEN c.charged>0 THEN 'estimated' ELSE 'unconfirmed' END";
  const gaps=tables(db,'agent_jobs')?`
    UNION ALL
    SELECT a.job,a.owner,a.plan,'agent',a.route,a.created,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'unmetered',NULL,NULL,NULL,NULL,NULL,'task','unmetered',NULL
      FROM ai_tasks a JOIN agent_jobs j ON j.id=a.job AND j.owner=a.owner
      WHERE j.state IN ('complete','running','uncertain') AND a.created>=:start AND a.created<:end
        AND NOT EXISTS (SELECT 1 FROM ai_ledger WHERE owner=a.owner AND work>=a.job||'/' AND work<a.job||'0')
        AND NOT EXISTS (SELECT 1 FROM token_calls WHERE owner=a.owner AND id>=a.job||'/' AND id<a.job||'0')`:'';
  return `events AS (
    SELECT l.work,l.owner,l.plan,l.channel,l.route,l.created,${cost} cost,${residual} residual,
      coalesce(${omniModel},m.model,f.model,${resolved}) model,
      coalesce(s.origin,f.origin,CASE WHEN (${resolved}) IS NOT NULL THEN 'identity' END) origin,
      ${quote} quote,${tariff} tariff,
      CASE WHEN c.status='actual' THEN c.charged ELSE l.input+l.output END tokens,
      -- A flat rate can leave a zero in the price proof even without a measured split.
      coalesce(${cached},CASE WHEN p.hit>0 OR (l.input>0 AND p.a!=p.c) THEN p.hit END) cached,
      coalesce(c.status,'legacy') state,l.input,l.output,p.a unitIn,p.b unitOut,p.c unitCache,
      CASE WHEN c.id IS NULL THEN 'ledgerOnly' ELSE 'linked' END entry,
      CASE WHEN c.status IN ('estimated','held') THEN ${pending}
        WHEN typeof(l.input)!='integer' OR typeof(l.output)!='integer' OR l.input<0 OR l.output<0 OR l.input+l.output=0 THEN 'counts'
        WHEN ${blocked} IS NOT 0 AND c.status='actual' AND c.charged IS NOT l.input+l.output THEN 'differentTotal'
        WHEN ${blocked} IS NULL THEN 'legacyUsage' WHEN ${blocked}!=0 THEN 'blocked'
        WHEN ${fingerprint} IS NULL THEN 'identity' WHEN ${tariffId} IS NULL THEN 'rate' ELSE 'cache' END missing,${omniSource} costSource
      FROM ai_ledger l LEFT JOIN ai_price_proof p USING(work)
      LEFT JOIN token_calls c ON c.id=l.work AND c.owner=l.owner
      LEFT JOIN model_observations m USING(work) LEFT JOIN model_sources s USING(work)
      LEFT JOIN finance_models f USING(work) ${joins}
      WHERE l.created>=:start AND l.created<:end
    UNION ALL
    SELECT c.id,c.owner,c.plan,c.channel,NULL,c.created,NULL,NULL,NULL,NULL,NULL,NULL,
      CASE WHEN c.status='actual' THEN c.charged END,NULL,CASE WHEN c.status='actual' THEN 'orphan' ELSE c.status END,
      NULL,NULL,NULL,NULL,NULL,'unmatched',CASE WHEN c.status='actual' THEN 'orphan' ELSE ${pending} END,NULL
      FROM token_calls c WHERE c.created>=:start AND c.created<:end
        AND NOT EXISTS (SELECT 1 FROM ai_ledger l WHERE l.work=c.id AND l.owner=c.owner)
    ${gaps}
  ), detail AS (
    SELECT e.*,u.handle,${jobKey} job,a.provider,a.subscription,coalesce(a.source,'legacy') source,
      CASE WHEN cost IS NULL AND quote IS NULL AND tariff IS NULL THEN missing END priceReason,
      CASE WHEN cost IS NULL AND quote IS NULL AND tariff IS NULL THEN
        CASE WHEN state NOT IN ('actual','legacy') THEN 'receipt'
          WHEN missing IN ('identity','rate','cache') THEN missing ELSE 'usage' END END priceIssue
    FROM events e LEFT JOIN users u ON u.id=e.owner
      LEFT JOIN finance_access a ON a.work=e.work AND entry IN ('linked','unmatched')
  )`;
}
function latencyWindow(db,start,end,compare){
  const empty={start,end,count:0,excluded:0,median:null,p95:null,totalP95:null,gatewayP95:null,gatewayCount:0,preparation:[]};
  if(!tables(db,'chat_latency'))return empty;
  const ingress=tables(db,'chat_latency_ingress');
  const rows=db.prepare(`WITH timed AS (
      SELECT t.first_ms first,t.total_ms total,t.prepared,
        ${ingress?"CASE WHEN typeof(i.gateway_first_ms)='integer' AND i.gateway_first_ms BETWEEN 0 AND t.first_ms THEN i.gateway_first_ms END":'NULL'} gateway
      FROM chat_latency t ${ingress?'LEFT JOIN chat_latency_ingress i USING(work)':''}
      WHERE t.created>=:start AND t.created<:end
        AND typeof(t.total_ms)='integer' AND typeof(t.first_ms)='integer' AND t.first_ms BETWEEN 0 AND t.total_ms
        ${compare?'AND t.created-t.total_ms>=:start':''}
    ), cohorts AS (
      SELECT first,total,gateway,-1 cohort FROM timed UNION ALL
      SELECT first,total,gateway,prepared FROM timed WHERE prepared IN (0,1)
    ), ranked AS (
      SELECT *,count(*) OVER (PARTITION BY cohort) n,count(gateway) OVER (PARTITION BY cohort) ng,
        row_number() OVER (PARTITION BY cohort ORDER BY first) rf,
        row_number() OVER (PARTITION BY cohort ORDER BY total) rt,
        row_number() OVER (PARTITION BY cohort ORDER BY gateway NULLS LAST) rg FROM cohorts
    )
    SELECT cohort,max(n) count,max(ng) gatewayCount,
      CAST(round(avg(first) FILTER (WHERE rf BETWEEN (n+1)/2 AND (n+2)/2)) AS INTEGER) median,
      max(first) FILTER (WHERE rf=(95*n+99)/100) p95,
      max(total) FILTER (WHERE rt=(95*n+99)/100) totalP95,
      max(gateway) FILTER (WHERE rg=(95*ng+99)/100) gatewayP95
      FROM ranked GROUP BY cohort ORDER BY cohort`).all({start,end});
  const samples=db.prepare('SELECT count(*) n FROM chat_latency WHERE created>=? AND created<?').get(start,end).n;
  if(!rows.length)return {...empty,excluded:samples};
  const [{cohort,...all},...groups]=rows;
  return {start,end,...all,excluded:samples-all.count,
    preparation:groups.map(({cohort,...values})=>({prepared:!!cohort,...values}))};
}
// Compare the last completed attempt of each task. A recovered draft can
// complete without a new dispatch. Never mix its old model receipt with
// the current worker attempt or count the time it waited for a human.
function taskWindow(db,start,end,compare){
  const rows=db.prepare(`WITH attempts AS (
    SELECT j.updated done,p.attempt,p.sent,p.returned,p.reviewed,
      (SELECT CASE WHEN e.state='queued' THEN e.created END FROM agent_events e WHERE e.job=j.id
        AND e.seq<(SELECT CASE WHEN r.created=p.attempt THEN r.seq END FROM agent_events r WHERE r.job=j.id
          AND r.state='running' ORDER BY r.seq DESC LIMIT 1) ORDER BY e.seq DESC LIMIT 1) queued,
      (SELECT created FROM agent_activity a WHERE a.job=j.id AND a.kind IN ('agent-request','page-analysis')
        AND a.created BETWEEN p.sent AND p.returned ORDER BY a.seq LIMIT 1) admitted
    FROM agent_jobs j LEFT JOIN agent_phases p ON p.job=j.id
    WHERE j.state='complete' AND j.updated>=:start AND j.updated<:end
    ), valid AS (
      SELECT attempt-queued waiting,sent-attempt dispatch,admitted-queued model,
        returned-sent execution,reviewed-returned review,done-queued total FROM attempts
      WHERE typeof(queued)='integer' AND typeof(attempt)='integer' AND typeof(sent)='integer'
        AND typeof(returned)='integer' AND typeof(reviewed)='integer' AND typeof(done)='integer'
        AND queued>=0 AND queued<=attempt AND attempt<=sent AND sent<=returned AND returned<=reviewed
        AND reviewed<=done ${compare?'AND queued>=:start':''}
        AND (admitted IS NULL OR typeof(admitted)='integer')
    ), ranked AS (
      SELECT *,count(*) OVER () n,count(model) OVER () nm,
        row_number() OVER (ORDER BY waiting) rw,row_number() OVER (ORDER BY dispatch) rd,
        row_number() OVER (ORDER BY model NULLS LAST) rm,row_number() OVER (ORDER BY execution) rx,
        row_number() OVER (ORDER BY review) rr,row_number() OVER (ORDER BY total) rt FROM valid
    )
    SELECT count(*) count,(SELECT count(*) FROM attempts)-count(*) excluded,count(model) modelCount,
      max(waiting) FILTER (WHERE rw=(95*n+99)/100) waitP95,
      max(dispatch) FILTER (WHERE rd=(95*n+99)/100) dispatchP95,
      max(model) FILTER (WHERE rm=(95*nm+99)/100) modelP95,
      max(execution) FILTER (WHERE rx=(95*n+99)/100) executionP95,
      max(review) FILTER (WHERE rr=(95*n+99)/100) reviewP95,
      max(total) FILTER (WHERE rt=(95*n+99)/100) totalP95
    FROM ranked`).get({start,end});
  return {start,end,...rows};
}

export {tables,events,latencyWindow,taskWindow};
