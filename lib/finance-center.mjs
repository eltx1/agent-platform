import {createHash} from 'node:crypto';
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';
import {DatabaseSync} from 'node:sqlite';
import {freePlan} from './subscriptions.mjs';
import {release} from './worker-release.mjs';
import {historicalSchema,historyCoverage,queueHistorical} from './historical-estimates.mjs';
import {performanceSchema} from './model-performance.mjs';
import {priceEvidenceSQL} from './price-evidence.mjs';
import {statementReport,statementFees,cashJournalSQL,priceReasons,usd} from './statement-reconciliation.mjs';
import {quotaSchema,quotaEvidence,providerReport,writeProvider,guardLegacy} from './free-quota.mjs';

const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const pageSize=40;
const tables=(db,name)=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const jobKey="CASE WHEN instr(e.work,'/') THEN substr(e.work,1,instr(e.work,'/')-1) ELSE e.work END";
const distinct={
  account:['owner','handle'],
  task:['owner,job','handle,job'],
  model:['route,model','route,model'],
  call:['owner,work,entry','handle,job,work,route,model,channel,created,plan,entry,state,input,output,origin,unitIn,unitOut,unitCache,priceIssue,priceReason,costSource']
};

function schema(db){
  quotaSchema(db);
  performanceSchema(db);
  quotaEvidence(db);
  historicalSchema(db);
  db.exec(`CREATE TABLE IF NOT EXISTS finance_web_release(
    id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT NOT NULL,observed INTEGER NOT NULL)`);
  if(release)db.prepare(`INSERT INTO finance_web_release VALUES(1,?,?)
    ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,observed=excluded.observed
    WHERE revision<>excluded.revision`).run(release,Date.now());
  db.exec(`CREATE TABLE IF NOT EXISTS finance_access(
      work TEXT PRIMARY KEY REFERENCES token_calls(id) ON DELETE CASCADE,
      provider TEXT,subscription TEXT,source TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_models(
      work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE,model TEXT,origin TEXT,quote INTEGER);
    CREATE INDEX IF NOT EXISTS ai_tasks_month ON ai_tasks(created);
    CREATE TRIGGER IF NOT EXISTS finance_access_snapshot AFTER INSERT ON token_calls
      BEGIN
        INSERT INTO finance_access(work,provider,subscription,source)
        SELECT NEW.id,CASE WHEN count(*)=1 THEN max(provider) END,CASE WHEN count(*)=1 THEN max(subscription) END,
          CASE WHEN count(*)>1 THEN 'overlap' WHEN count(*)=1 THEN 'subscription' ELSE 'other' END
        FROM billing_sources WHERE user=NEW.owner AND plan=NEW.plan AND until>NEW.created
          AND NOT EXISTS (SELECT 1 FROM memberships WHERE user=NEW.owner AND (until IS NULL OR until>NEW.created));
      END;
    DROP TRIGGER IF EXISTS finance_keep_model;
    CREATE TRIGGER IF NOT EXISTS finance_keep_evidence BEFORE DELETE ON model_observations
      BEGIN
        INSERT INTO finance_models(work,model,origin,quote)
        SELECT l.work,OLD.model,s.origin,CASE WHEN l.cost IS NULL AND typeof(s.quote)='integer'
          AND s.quote BETWEEN 1 AND 10000000000000 THEN s.quote END
          FROM ai_ledger l LEFT JOIN model_sources s USING(work)
          WHERE l.work=OLD.work AND (OLD.model IS NOT NULL OR s.quote IS NOT NULL)
        ON CONFLICT(work) DO UPDATE SET model=coalesce(excluded.model,model),
          origin=coalesce(excluded.origin,origin),quote=coalesce(quote,excluded.quote);
      END;`);
  // Old installations may have no relay telemetry or a different schema.
  if(priceEvidenceSQL(db).hasRelay)db.exec(`
    CREATE TRIGGER IF NOT EXISTS finance_keep_relay BEFORE DELETE ON relay_timings
      WHEN typeof(OLD.nanoUSD)='integer' AND OLD.nanoUSD BETWEEN 1 AND 10000000000000
      BEGIN
        INSERT INTO finance_models(work,quote)
        SELECT work,OLD.nanoUSD FROM ai_ledger WHERE work=OLD.work AND cost IS NULL
        ON CONFLICT(work) DO UPDATE SET quote=excluded.quote;
      END;`);
}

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
const sums=`count(*) calls,count(cost) priced,count(costSource) omni,count(*)-count(cost) unknown,
      total(cost)+total(residual)/10000.0 cost,total(tokens) tokens,count(tokens) measured,
      sum(cached) cached,count(cached) cacheReported,count(*) FILTER(WHERE entry IN ('linked','ledgerOnly')) ledger,
      count(quote) quoted,total(quote)/1000.0 estimate,
      count(tariff) tariffed,total(tariff) tariffEstimate,
      count(*)-count(cost)-count(quote)-count(tariff) noPrice,
      count(*) FILTER(WHERE state NOT IN ('actual','legacy')) gaps,
      count(*) FILTER(WHERE origin='counters') provisional,
      count(*) FILTER(WHERE model IS NULL) unresolved`;
function costs(db,view,args,owner,task,model,issue){
  const [key,fields]=distinct[view];
  const filter=['1'];
  if(owner){filter.push('handle=:handle');args.handle=owner}
  if(task){filter.push('job=:job');args.job=task}
  if(model){filter.push('(model=:model OR route=:model)');args.model=model}
  if(issue){
    if(!priceReasons.includes(issue))fail();
    filter.push('priceReason=:issue');args.issue=issue;
  }
  return db.prepare(`WITH ${events(db)}
    SELECT ${fields},${sums},${preciseSums},count(DISTINCT plan) plans,count(DISTINCT model) models
    FROM detail WHERE ${filter.join(' AND ')} GROUP BY ${key}
    ORDER BY ${view==='call'?'created DESC':'cost DESC,calls DESC'},${key}
    LIMIT ${pageSize+1} OFFSET :offset`).all(args).map(({whole,tail,quoteWhole,quoteTail,...row})=>({
      ...row,pricedUSD:row.priced?usd(metered({whole,tail})):null,
      routerUSD:row.quoted?usd(quoted({quoteWhole,quoteTail})):null
    }));
}

// Keep monetary sums in small integral components. Convert to BigInt
// before multiplying by the 10^-10 USD precision used on the statement.
// Router predictions can fill a separate scenario, never recorded costs.
const preciseSums=`CAST(sum(cost) AS TEXT) whole,CAST(sum(residual) AS TEXT) tail,
  CAST(sum(quote/1000) AS TEXT) quoteWhole,CAST(sum(quote%1000) AS TEXT) quoteTail`;
const cent=100000000n,micro=10000n;
const metered=x=>BigInt(x.whole??0)*micro+BigInt(x.tail??0);
const quoted=x=>BigInt(x.quoteWhole??0)*micro+BigInt(x.quoteTail??0)*10n;
const roundShare=(amount,denominator)=>amount<0n?-roundShare(-amount,denominator):
  (amount+denominator/2n)/denominator;
function expenses(fixed,common,tokens,total,group=0,groupTokens=0){
  // Carry the exact fraction through the target-price calculation. Rounding
  // an average down before solving for the minimum cents can miss a target.
  const all=BigInt(total||1),plan=BigInt(groupTokens||1),weight=BigInt(tokens??0);
  const scale=all*plan;
  const units=cent*(BigInt(fixed)*scale+weight*(BigInt(common)*plan+BigInt(group)*all));
  return {units,scale,rounded:roundShare(units,scale)};
}
function preview(x,share,accounts,targetBps){
  const unavailable={basis:null,unitUSD:null,contributionUSD:null,minimumUSD:null,meetsTarget:null};
  // A mixed history with a missing receipt, non-router estimate, or a
  // combined invoice cannot produce a per-customer price suggestion.
  if(!share||!accounts||!x.calls||x.gaps||x.unknown!==x.quoted)return unavailable;
  const numerator=(metered(x)+quoted(x))*share.scale+share.units;
  const denominator=BigInt(accounts)*share.scale;
  const minimumDenominator=denominator*cent*BigInt(10000-targetBps);
  // A positive percentage requires a positive sales price, even on a
  // measured free model. With a zero target, zero still breaks even.
  const minimumCents=!numerator&&targetBps>0?1n:(numerator*10000n+minimumDenominator-1n)/minimumDenominator;
  return {basis:x.quoted?'routerEstimate':'priced',unitUSD:usd(roundShare(numerator,denominator)),
    contributionUSD:x.price==null?null:usd(roundShare(BigInt(x.price)*cent*denominator-numerator,denominator)),
    minimumUSD:usd(minimumCents*cent),meetsTarget:x.price==null?null:BigInt(x.price)>=minimumCents};
}

// A subscription is bound at admission, even if the plan or account changes
// before settlement. The provider's external identifier stays server-side.
const label=(provider,subscription)=>createHash('sha256').update(JSON.stringify([provider,subscription])).digest('hex').slice(0,12);
function profits(db,args,owner,month,allocate){
  const invoice=db.prepare('SELECT cents FROM ai_invoice_totals WHERE month=? ORDER BY revision DESC LIMIT 1').get(month)?.cents!=null;
  const shared=db.prepare(`SELECT a.plan,sum(c.cents) cents FROM ai_cash c LEFT JOIN ai_allocations a USING(receipt)
    WHERE c.created>=? AND c.created<? AND c.kind='expense' AND NOT EXISTS(SELECT 1 FROM billing_fees f WHERE f.expense=c.receipt)
    GROUP BY a.plan`).all(args.start,args.end);
  const operating=new Map(shared.map(x=>[x.plan,x.cents]));
  const general=operating.get(null)??0;
  if(owner)args.handle=owner;
  const rows=db.prepare(`WITH ${events(db)},
    actual AS (
      SELECT owner,provider,subscription,plan,${sums},${preciseSums},
        count(*) FILTER(WHERE tokens IS NULL OR state NOT IN ('actual','legacy')) missing
      FROM detail GROUP BY owner,provider,subscription,plan
    ), cash AS (
      ${cashJournalSQL} WHERE c.created>=:start AND c.created<:end AND b.user IS NOT NULL
    ), payments AS (
      SELECT owner,provider,subscription,plan,
        sum(CASE WHEN kind='income' THEN cents ELSE 0 END) sales,
        sum(CASE WHEN kind='refund' THEN cents ELSE 0 END) refunds,
        sum(fee) fees,count(*)-count(fee) unknownFees,sum(broken) broken
      FROM cash GROUP BY owner,provider,subscription,plan
    ), keys AS (
      SELECT owner,provider,subscription,plan FROM actual UNION SELECT owner,provider,subscription,plan FROM payments
    ), sums AS (
      SELECT k.owner,k.provider,k.subscription,k.plan,p.sales,p.refunds,p.fees,p.unknownFees,p.broken,
        a.calls,a.tokens,a.unknown,a.gaps,a.quoted,a.estimate,a.tariffed,a.tariffEstimate,
        a.whole,a.tail,a.quoteWhole,a.quoteTail,a.omni,a.priced,a.noPrice,
        sum(a.tokens) OVER () allTokens,sum(a.tokens) OVER (PARTITION BY k.plan) planTokens,
        total(a.missing) OVER () missing,total(a.missing) OVER (PARTITION BY k.plan) planMissing,
        max(CASE WHEN k.subscription IS NULL THEN 1 ELSE 0 END) OVER(PARTITION BY k.owner,k.plan) ambiguous
      FROM keys k LEFT JOIN actual a ON a.owner=k.owner AND a.plan IS k.plan AND a.provider IS k.provider AND a.subscription IS k.subscription
      LEFT JOIN payments p ON p.owner=k.owner AND p.plan IS k.plan AND p.provider IS k.provider AND p.subscription IS k.subscription
    )
    SELECT u.handle,s.*,CASE WHEN s.plan=:free THEN 0 ELSE r.monthly_cents END price
    FROM sums s LEFT JOIN users u ON s.owner=u.id LEFT JOIN pricing r ON s.plan=r.plan
    ${owner?'WHERE u.handle=:handle':''}
    ORDER BY u.handle,s.plan,s.provider,s.subscription LIMIT ${pageSize+1} OFFSET :offset`).all({...args,free:freePlan});
  const items=rows.map(x=>{
    const group=operating.get(x.plan)??0;
    const tokens=x.tokens??0,fees=x.fees??0,billed=metered(x);
    const partialUnits=(BigInt(x.sales??0)-BigInt(x.refunds??0)-BigInt(fees))*cent-billed;
    const amount=value=>value==null?null:Number(value)/Number(micro);
    // Shared costs are scenario-only, never new ledger entries. A category
    // with no known denominator cannot be allocated or silently dropped.
    const covered=(!general||!x.missing&&x.allTokens>0)&&(!group||!x.planMissing&&x.planTokens>0);
    const share=!(general||group)||allocate&&covered?
      expenses(0,general,tokens,x.allTokens,group,x.planTokens):null;
    const reasons=[];
    if(!x.subscription)reasons.push('unassigned');
    else if(x.ambiguous)reasons.push('overlap');
    if(x.sales==null)reasons.push('noCash');
    if(x.unknownFees)reasons.push('fees');
    if(x.broken)reasons.push('broken');
    if(x.unknown||x.gaps)reasons.push('cost');
    if(invoice)reasons.push('invoice');
    if(!share)reasons.push('overhead');
    const netUnits=reasons.length?null:roundShare(partialUnits*share.scale-share.units,share.scale);
    const scenario=preview(x,invoice||!x.subscription||x.ambiguous?null:share,1,0);
    return {handle:x.handle,plan:x.plan,provider:x.provider,ref:x.subscription?label(x.provider,x.subscription):null,
      calls:x.calls??0,tokens,sales:x.sales??0,refunds:x.refunds??0,fees,cost:amount(billed),partial:amount(partialUnits),
      overhead:amount(share?.rounded),net:amount(netUnits),reasons,
      price:x.price,omni:x.omni??0,priced:x.priced??0,noPrice:x.noPrice??0,scenario,routerUSD:x.quoted?usd(quoted(x)):null,
      amountsUSD:{priced:x.priced?usd(billed):null,partial:usd(partialUnits),overhead:usd(share?.rounded),net:usd(netUnits)},
      unknown:x.unknown??0,unknownFees:x.unknownFees??0,quoted:x.quoted??0,estimate:x.estimate??0,
      tariffed:x.tariffed??0,tariffEstimate:x.tariffEstimate??0};
  });
  return {items,shared,invoice,allocate};
}

// Hold measured usage constant and vary only the published monthly price.
// This is a unit-economics scenario. No catalogue edit is ever posted as cash.
// The sample includes each account with usage once per plan, even with retries.
function planMargins(db,args,month,target='0'){
  if(typeof target!=='string'||!/^(?:0|[1-9][0-9]{0,3})$/.test(target))fail();
  const targetBps=Number(target);
  const invoice=db.prepare('SELECT cents FROM ai_invoice_totals WHERE month=? ORDER BY revision DESC LIMIT 1').get(month)?.cents!=null;
  const rows=db.prepare(`WITH ${events(db)}, usage AS (
      SELECT plan,count(DISTINCT owner) accounts,${sums},${preciseSums},
        count(*) FILTER(WHERE tokens IS NULL OR tokens<0) missingTokens
      FROM detail GROUP BY plan
    ), operating AS (
      SELECT a.plan,sum(c.cents) cents FROM ai_cash c LEFT JOIN ai_allocations a USING(receipt)
      WHERE c.kind='expense' AND c.created>=:start AND c.created<:end
        AND NOT EXISTS (SELECT 1 FROM billing_fees f WHERE f.expense=c.receipt)
      GROUP BY a.plan
    ), basis AS (
      SELECT sum(tokens) denominator,total(missingTokens+gaps) uncertain,
        coalesce((SELECT cents FROM operating WHERE plan IS NULL),0) general FROM usage
    )
    SELECT p.code plan,CASE WHEN p.code=:free THEN 0 ELSE r.monthly_cents END price,
      coalesce(u.accounts,0) accounts,coalesce(u.calls,0) calls,coalesce(u.unknown,0) unknown,
      coalesce(u.gaps,0) gaps,u.cost,u.tokens,coalesce(o.cents,0) expenses,b.*,
      u.whole,u.tail,u.quoteWhole,u.quoteTail,coalesce(u.omni,0) omni,coalesce(u.quoted,0) quoted,
      coalesce(u.noPrice,0) noPrice,coalesce(u.tariffed,0) tariffed
    FROM plans p LEFT JOIN pricing r ON r.plan=p.code LEFT JOIN usage u ON u.plan=p.code
      LEFT JOIN operating o ON o.plan=p.code CROSS JOIN basis b
    ORDER BY p.rowid LIMIT ${pageSize+1} OFFSET :offset`).all({...args,free:freePlan});
  const items=rows.map(x=>{
    const reasons=[];
    if(!x.accounts)reasons.push('sample');
    if(x.price==null)reasons.push('price');
    if(x.unknown||x.gaps)reasons.push('cost');
    if(invoice)reasons.push('invoice');
    const share=x.general===0||!x.uncertain&&x.denominator>0?expenses(x.expenses,x.general,x.tokens,x.denominator):null;
    if(!share)reasons.push('allocation');
    const overhead=share?Number(share.units)/Number(share.scale)/Number(micro):null;
    const scenario=preview(x,invoice?null:share,x.accounts,targetBps);
    const unitCost=x.accounts&&!x.unknown&&!x.gaps&&!invoice&&overhead!==null?(x.cost+overhead)/x.accounts:null;
    const contribution=!reasons.length?x.price*10000-unitCost:null;
    return {plan:x.plan,price:x.price,accounts:x.accounts,calls:x.calls,unknown:x.unknown,gaps:x.gaps,
      omni:x.omni,quoted:x.quoted,noPrice:x.noPrice,tariffed:x.tariffed,scenario,
      pricedUSD:x.calls>x.unknown?usd(metered(x)):null,overheadUSD:usd(share?.rounded),
      cost:x.cost,overhead,unitCost,contribution,ratio:contribution!=null&&x.price>0?contribution/(x.price*10000):null,reasons};
  });
  return {items,invoice,targetBps};
}

// Exact nearest rank over completed, measured native chats. The recorder
// timestamps completion. Exclude boundary-spanning calls in the comparison
// so no pre-release request can be counted as a post-release observation.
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
      max(first) FILTER (WHERE rf=(n+1)/2) median,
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
function verification(db,q,args,month,now){
  const web=db.prepare('SELECT substr(revision,1,10) revision,observed FROM finance_web_release WHERE id=1').get();
  const days=Number(q.days??7);
  if(!Number.isSafeInteger(days)||days<1||days>30||q.days!=null&&String(days)!==String(q.days))fail();
  const cutoff=q.cutoff==null?web?.observed??null:Number(q.cutoff);
  if(cutoff!=null&&(!Number.isSafeInteger(cutoff)||cutoff<Date.UTC(2000,0,1)||cutoff>now||
    q.cutoff!=null&&String(cutoff)!==String(q.cutoff)))fail();
  const span=cutoff?Math.min(now-cutoff,days*86400000):0;
  const before=span?latencyWindow(db,cutoff-span,cutoff,true):null;
  const after=span?latencyWindow(db,cutoff,cutoff+span,true):null;
  const delta=before?.count&&after?.count?after.p95-before.p95:null;
  const latency={web:web??null,days,cutoff,source:q.cutoff!=null?'manual':web?'web':null,
    month:latencyWindow(db,args.start,args.end,false),before,after,delta};
  if(['agent_jobs','agent_phases','agent_events','agent_activity'].every(name=>tables(db,name))){
    const left=span?taskWindow(db,cutoff-span,cutoff,true):null;
    const right=span?taskWindow(db,cutoff,cutoff+span,true):null;
    latency.tasks={month:taskWindow(db,args.start,args.end,false),before:left,after:right,
      delta:left?.count&&right?.count?right.totalP95-left.totalP95:null};
  }
  return {view:'verification',month,now,history:historyCoverage(db,args.start,args.end,now),latency};
}

export function financeCenter(db,{admin,live=false}){
  schema(db);
  const authorize=user=>{if(!admin(user))fail(403,'forbidden')};
  function bind(ai){
    if(live)return;
    const {select,admit}=ai;
    ai.select=(...args)=>guardLegacy(db,select(...args));
    if(admit)ai.admit=(owner,id,e,local,kind)=>{
      if(!local)ai.select(e.code,'agent',owner,kind);
      return admit(owner,id,e,local,kind);
    };
  }
  function read(user,q={},now=Date.now()){
    authorize(user);
    return readSnapshot(db,q,now,live);
  }
  let busy=0;
  async function readAsync(user,q={},now=Date.now()){
    authorize(user);
    // Avoid blocking chat, holds and signed callbacks on full-month grouping.
    // Tiny quota checks and test in-memory databases use the same snapshot.
    const path=db.location();
    if(!path||q.view==='quota')return readSnapshot(db,q,now,live);
    if(busy>=2)fail(429,'too_many');
    busy++;
    let reader,timer,expired=false;
    try{
      reader=new Worker(new URL(import.meta.url),{env:{},execArgv:[],workerData:{type:'finance',path,q,now,live},
        resourceLimits:{maxOldGenerationSizeMb:32,maxYoungGenerationSizeMb:8}});
      const answer=await new Promise(resolve=>{
        timer=setTimeout(()=>{expired=true;resolve(null)},15000);
        reader.once('message',resolve);
        reader.once('error',()=>resolve(null));
        reader.once('exit',()=>resolve(null));
      });
      if(answer?.invalid)fail();
      if(!answer?.data)fail(503,'offline');
      return answer.data;
    }finally{
      clearTimeout(timer);
      // A native SQLite step may outlast a cancellation. Count the slot
      // until the worker exits without keeping the HTTP request waiting.
      if(reader){
        const done=reader.terminate().catch(()=>{}).finally(()=>busy--);
        if(!expired)await done;
      }else busy--;
    }
  }
  function write(user,d,now=Date.now()){
    authorize(user);
    if(!d||typeof d!=='object'||Array.isArray(d))fail();
    if(d.action==='previewFees'){
      db.exec('SAVEPOINT finance_preview');
      try{return statementFees(db,user,d,now)}finally{db.exec('RELEASE finance_preview')}
    }
    db.exec('BEGIN IMMEDIATE');
    try{
      const target=d.action==='rescanCosts'?queueHistorical(db,d,now):
        d.action==='applyFees'?statementFees(db,user,d,now):writeProvider(db,d,live,now);
      db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)').run(user.id,'finance-'+d.action,target,now);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
    return {ok:true};
  }
  return {read,readAsync,write,bind};
}

function readSnapshot(db,q,now,live){
  function report(){
    const view=q.view??'account';
    if(view==='quota')return {view,now,...providerReport(db,live,now)};
    if(view!=='verification'&&view!=='plans'&&view!=='profit'&&view!=='statement'&&!Object.hasOwn(distinct,view))fail();
    const month=q.month||new Date(now).toISOString().slice(0,7);
    if(typeof month!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))fail();
    if(q.offset!=null&&!/^\d{1,8}$/.test(q.offset))fail();
    const filter=(s,re)=>!s?'':typeof s==='string'&&re.test(s)?s:fail();
    const owner=filter(q.handle,/^@?[a-z0-9._-]{1,32}$/i).replace(/^@/,'').toLowerCase();
    const task=filter(q.task,/^[a-z0-9_.:-]{1,128}$/i);
    const model=filter(q.model,/^[a-z0-9_.:+@/-]{1,256}$/i);
    const start=Date.parse(month+'-01'),d=new Date(start);
    const args={start,end:d.setUTCMonth(d.getUTCMonth()+1),offset:Number(q.offset??0)};
    if(view==='verification')return verification(db,q,args,month,now);
    const result=view==='statement'?statementReport(db,args,month,now,events(db),label,pageSize):
      view==='plans'?planMargins(db,args,month,q.targetBps):
      view==='profit'?profits(db,args,owner,month,q.allocate==='tokens'):
      {items:costs(db,view,args,owner,task,model,q.issue)};
    const more=result.items.length>pageSize;
    if(more)result.items.pop();
    return {...result,month,view,offset:args.offset,pageSize,more};
  }
  db.exec('SAVEPOINT finance_report');
  try{return report()}finally{db.exec('RELEASE finance_report')}
}

if(!isMainThread&&workerData?.type==='finance'){
  const {path,q,now,live}=workerData;
  const reader=new DatabaseSync(path,{readOnly:true,timeout:3000});
  try{
    reader.exec('PRAGMA query_only=ON; PRAGMA cache_size=-4096');
    parentPort.postMessage({data:readSnapshot(reader,q,now,live)});
  }catch(error){
    parentPort.postMessage({invalid:error.status===400});
  }finally{reader.close()}
}
