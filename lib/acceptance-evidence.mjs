import {routeAudit} from './route-audit.mjs';
import {reportedVoice} from './speech-feedback.mjs';
import {providerReport} from './free-quota.mjs';
import {freePlan} from './subscriptions.mjs';

// Run inside the operator's read-only snapshot. Output contains only aggregate
// counts, booleans or null. Null also covers missing tables and oversized
// cohorts. Never present a truncated sample as complete or an absent log as 0.
const day=86400000,week=7*day;
const interventions=new Set(['handoff','private','resume']);

// Totals alone deliberately cannot identify or pair users, sessions or jobs.
// Retain at most a rolling week of UTC date buckets. Counts prove a validated
// control reply only, not that the user saw the screen, signed in or uploaded.
export function setupBrowserEvidence(db,now=Date.now()){
  db.exec(`CREATE TABLE IF NOT EXISTS browser_control_days(
    day INTEGER PRIMARY KEY,handoffs INTEGER NOT NULL,privateOpened INTEGER NOT NULL,
    returns INTEGER NOT NULL,controlErrors INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS expire_browser_control_days AFTER INSERT ON browser_control_days
    BEGIN DELETE FROM browser_control_days WHERE day<NEW.day-6; END;`);
  db.prepare('DELETE FROM browser_control_days WHERE day<?').run(Math.floor(now/day)-6);
}
function record(db,event,now){
  // An optional counter must never convert an accepted handoff into a failed
  // request or cause a repeat. All fields and event keys are local constants.
  try{
    db.prepare(`INSERT INTO browser_control_days VALUES(?,?,?,?,?)
      ON CONFLICT(day) DO UPDATE SET handoffs=handoffs+excluded.handoffs,
        privateOpened=privateOpened+excluded.privateOpened,returns=returns+excluded.returns,
        controlErrors=controlErrors+excluded.controlErrors`)
      .run(Math.floor(now()/day),Number(event==='handoff'),Number(event==='private'),
        Number(event==='resume'),Number(event==='error'));
  }catch{/* Optional counters may be unavailable on a previous schema. */}
}
export async function trackedBrowserControl(db,action,dispatch,clock=Date.now){
  if(!interventions.has(action))return dispatch();
  let result;
  try{result=await dispatch()}
  catch(error){
    if(error?.code==='runtime_unavailable'||error?.name==='TimeoutError')record(db,'error',clock);
    throw error;
  }
  if(action==='handoff'&&result?.paused===true&&['busy','off'].includes(result.mode)||
      action==='private'&&result?.mode==='private'&&result.paused===true||
      action==='resume'&&result?.mode==='off'&&result.paused===false)record(db,action,clock);
  else if(action==='resume'&&result?.paused===true)record(db,'error',clock);
  return result;
}
const available=fn=>{
  try{return fn()}catch{return null}
};
function within(db,table,max=50000){
  // Table names come only from fixed callers. Do not materialize records.
  return !db.prepare('SELECT 1 FROM '+table+' LIMIT 1 OFFSET ?').get(max);
}
function linkedAccess(db,start,now){
  if(!within(db,'work_accounts')||!within(db,'work_account_activity'))return null;
  // accessed advances on an authorized provider request, including identity
  // checks. It does not say whether mailbox/file contents were fetched.
  // Re-connecting replaces the prior activity. Local unlink does not attest
  // revocation at the external service. No credential field is selected.
  const summary=db.prepare(`SELECT
      (SELECT count(*) FROM work_accounts WHERE provider=:p) linked,
      count(*) FILTER (WHERE a.provider IS NOT NULL AND h.disconnected IS NULL
        AND h.accessed BETWEEN :start AND :now AND (h.connected IS NULL OR h.connected<=h.accessed)) accessed,
      count(*) FILTER (WHERE a.provider IS NULL AND h.disconnected BETWEEN :start AND :now
        AND (h.connected IS NULL OR h.connected<=h.disconnected)) disconnected,
      count(*) FILTER (WHERE a.provider IS NULL AND h.disconnected BETWEEN :start AND :now
        AND h.accessed BETWEEN :start AND h.disconnected
        AND (h.connected IS NULL OR h.connected<=h.accessed)) accessThenDisconnect
    FROM work_account_activity h LEFT JOIN work_accounts a USING(owner,provider)
    WHERE h.provider=:p`);
  return Object.fromEntries(['gmail','drive','github'].map(p=>[p,{...summary.get({p,start,now})}]));
}
function navigation(db,start,now){
  const today=Math.floor(now/day);
  const controls=available(()=>db.prepare(`SELECT coalesce(sum(handoffs),0) handoffs,
      coalesce(sum(privateOpened),0) privateOpened,coalesce(sum(returns),0) returns,
      coalesce(sum(controlErrors),0) controlErrors FROM browser_control_days
      WHERE day BETWEEN ? AND ?`).get(today-6,today));
  // A blank tab can be verified without a later confirmed navigation. Neither
  // event is a human takeover, manual sign-in, upload or return of control.
  const tabs=available(()=>within(db,'agent_tab_opens')&&db.prepare(`SELECT count(*) tabOpened,
      count(*) FILTER (WHERE l.created BETWEEN a.created AND ?) tabLoaded
    FROM agent_tab_opens a LEFT JOIN agent_tab_loads l ON l.opened=a.seq
    WHERE a.created BETWEEN ? AND ?`).get(now,start,now));
  if(!tabs&&!controls)return null;
  return {tabOpened:tabs?.tabOpened??null,tabLoaded:tabs?.tabLoaded??null,
    ...(controls??{handoffs:null,privateOpened:null,returns:null,controlErrors:null})};
}
function eligibleRoutes(db,now){
  // Reuse the actual provider gates. This is preflight eligibility assuming
  // live metering, not proof of assignment, use or provider-side billing caps.
  if(!within(db,'ai_models',2048)||!within(db,'ai_access',2048)||!within(db,'ai_routing',2048))return null;
  const {pools}=providerReport(db,true,now);
  return pools.reduce((n,p)=>n+(['ready','low'].includes(p.state)?p.routes.length-p.strictBlocks.length:0),0);
}
function quotaState(db,start,now){
  if(!within(db,'plans',1024)||!within(db,'free_pools',256)||!within(db,'free_routes',2048))return null;
  const config=db.prepare(`SELECT count(*) plans,count(f.plan) strictPlans,
    max(CASE WHEN p.code=? THEN f.plan IS NOT NULL END) freePlanStrict,
    (SELECT count(*) FROM free_pools) pools,
    (SELECT count(*) FROM free_routes r JOIN free_pools p USING(pool)
      LEFT JOIN free_disabled d USING(pool) WHERE d.pool IS NULL) protectedRoutes,
    (SELECT count(*) FROM free_incidents) routeIncidents,
    (SELECT count(*) FROM free_price_incidents) chargeIncidents
    FROM plans p LEFT JOIN free_plans f ON f.plan=p.code`).get(freePlan);
  // Strict holds can include rejected or unsettled calls. A signed positive
  // amount is exposure, even if the operator acknowledged an incident later.
  // No price means no OmniRoute price, regardless of admission/quote evidence.
  const strict=available(()=>db.prepare(`WITH recent AS (
      SELECT id FROM free_evidence WHERE created BETWEEN ? AND ? LIMIT 50001)
    SELECT count(s.id) strictHolds,count(c.work) strictPriced,
      count(*) FILTER (WHERE c.units>0) strictPositive,
      count(*) FILTER (WHERE s.id IS NOT NULL AND c.work IS NULL) strictNoPrice
    FROM recent r LEFT JOIN free_strict_calls s ON s.id=r.id
    LEFT JOIN ai_omni_costs c ON c.work=s.id HAVING count(*)<=50000`).get(start,now));
  // Keep the full ledger denominator independent of hold retention. Missing
  // historical policy evidence cannot establish whether a call was protected.
  const calls=available(()=>db.prepare(`WITH recent AS (
      SELECT plan,work FROM ai_ledger WHERE created BETWEEN :start AND :now LIMIT 50001)
    SELECT count(*) FILTER (WHERE plan=:plan) freePlanCalls,
      count(*) FILTER (WHERE plan=:plan AND s.id IS NOT NULL) freePlanProtected,
      count(*) FILTER (WHERE plan=:plan AND c.units>0) freePlanPositive,
      count(*) FILTER (WHERE plan=:plan AND c.work IS NULL) freePlanNoPrice
    FROM recent r LEFT JOIN free_strict_calls s ON s.id=r.work
    LEFT JOIN ai_omni_costs c ON c.work=r.work HAVING count(*)<=50000`).get({start,now,plan:freePlan}));
  return {...config,freePlanStrict:config.freePlanStrict===null?null:!!config.freePlanStrict,
    eligibleRoutes:available(()=>eligibleRoutes(db,now)),
    ...(strict??{strictHolds:null,strictPriced:null,strictPositive:null,strictNoPrice:null}),
    ...(calls??{freePlanCalls:null,freePlanProtected:null,freePlanPositive:null,freePlanNoPrice:null})};
}
export function acceptanceEvidence(db,now=Date.now()){
  if(!Number.isSafeInteger(now)||now<0||now>8640000000000000)throw Error('invalid time');
  const start=now-week;
  const voice=available(()=>reportedVoice(db,now));
  const routes=available(()=>routeAudit(db,start,now));
  const combo=available(()=>db.prepare('SELECT count(*) plans,count(*) FILTER (WHERE plan=?) restricted FROM combo_only_plans').get(freePlan));
  return {connections:available(()=>linkedAccess(db,start,now)),quota:available(()=>quotaState(db,start,now)),
    browser:available(()=>navigation(db,start,now)),physicalVoice:null,
    ...(combo?{comboPolicy:{plans:combo.plans,free:combo.restricted===1}}:{}),...(routes?{routes}:{}),...(voice?{reportedVoice:voice}:{})};
}
