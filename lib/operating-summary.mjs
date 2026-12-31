// Private server-side measurement only. The caller must authenticate the
// operator and keep the full result out of public logs and release checks.
// No writes, setup, inference, token holds or external provider calls.
import {events as financeEvents,tables,latencyWindow,taskWindow} from './finance-queries.mjs';
import {historyCoverage} from './historical-estimates.mjs';
import {statementReport,usd} from './statement-reconciliation.mjs';
import {capacityReport} from './quality-center.mjs';
import {modelOverlap} from './operations.mjs';

const day=86400000;
const has=(db,...names)=>names.every(name=>tables(db,name));
const monthKey=start=>new Date(start).toISOString().slice(0,7);
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const pick=(row,fields)=>Object.fromEntries(fields.split(' ').map(k=>[k,valid(row[k])?row[k]:null]));

// An independent scenario for the operator selecting the gateway as the
// accounting source. It cannot enter books or allocate shared usage to users.
// A partial key subtotal, unverified fee or an invoice takes it off screen.
function keyBasis(router,month,total,a,broken,missingFees){
  const bill=router?.months?.find(x=>x.month===month)?.ledger;
  if(broken||missingFees||a.feeDifference!=='0.00'||a.invoice!=null||
     !bill?.priced||bill.count!==bill.priced||bill.failed||bill.unpriced||
     typeof bill.usd!=='string'||!/^\d{1,12}\.\d{10}$/.test(bill.usd))return null;
  const cost=BigInt(bill.usd.replace('.',''));
  if(cost<=0n)return null;
  const cash=(total('sales')-total('refunds')-total('expense'))*100000000n;
  return {at:router.at,rows:bill.priced,usd:usd(cost),balanceUSD:usd(cash-cost)};
}
function billing(db,events,start,boundary,now,router){
  const month=monthKey(start),end=Math.min(now+1,boundary);
  const history=historyCoverage(db,start,end,now);
  // Discard the per-receipt projection and provider groups at this boundary.
  const {groups,coverage:c,missingFees,broken,amountsUSD:a}=statementReport(db,{start,end,offset:0},month,now,events,()=>null,0);
  const total=field=>groups.reduce((n,g)=>n+BigInt(g[field]),0n);
  const money=field=>usd(total(field)*100000000n);
  const counts=pick(history.sources,'provider calculated ledger admission quote tariff missing');
  if(c.ledger!==history.calls||c.priced!==history.matched+counts.admission||
      c.tariffed!==counts.tariff||c.quoted!==counts.quote)throw Error('coverage mismatch');
  const sourceGaps=Object.fromEntries(['receipt','counts','differentTotal','timing','route','fallback','identity',
    'expired','settling','waiting','noLog','noEvidence','ambiguous','duplicate','dense']
      .map(key=>[key,history.missingReasons.find(r=>r.reason===key)?.count]).filter(([,n])=>n));
  return {month,closed:boundary<=now,keyEstimate:keyBasis(router,month,total,a,broken,missingFees),
    ledger:{calls:history.calls,...counts,matched:history.matched,confirmedZero:history.confirmedZero,
      matchedUSD:history.matchedUSD,pricedUSD:c.priced?a.known:null,routerEstimateUSD:c.routerUSD,
      tariffEstimateUSD:c.tariffed?(c.tariffEstimate/1e6).toFixed(10):null},
    gaps:{unmatched:c.entries.unmatched.calls,unmetered:c.entries.task.calls,unconfirmed:c.gaps,
      missingFees,broken,eligible:history.eligibleNow,sourceGaps},
    cash:{entries:Number(total('entries')),salesUSD:money('sales'),refundsUSD:money('refunds'),feesUSD:a.fees,
      operatingUSD:a.operating,invoiceUSD:a.invoice,netUSD:a.net}};
}

function period(db,start,end){
  if(!valid(start)||!valid(end)||start>=end)return null;
  const measured=has(db,'chat_latency')?latencyWindow(db,start,end,true):null;
  const chat=measured?pick(measured,'count excluded median p95 totalP95 gatewayP95 gatewayCount'):null;
  if(chat)for(const g of measured.preparation)chat[g.prepared?'prepared':'unprepared']=pick(g,'count p95');
  const agent=has(db,'agent_jobs','agent_phases','agent_events','agent_activity')?
    pick(taskWindow(db,start,end,true),'count excluded modelCount waitP95 dispatchP95 modelP95 executionP95 reviewP95 totalP95'):null;
  return {start,end,chat,agent};
}

function concurrency(db,now){
  if(!has(db,'agent_jobs','agent_events'))return null;
  const jobs=db.prepare(`SELECT count(*) FILTER(WHERE state='queued') queued,
      count(*) FILTER(WHERE state='running') running,
      count(*) FILTER(WHERE state='complete' AND updated>=? AND updated<=?) completedDay
    FROM agent_jobs`).get(now-day,now);
  // Only observations are reported. Neither peak activity nor a configured
  // ceiling is a safe operating limit or a forecast of spare resources.
  const c=capacityReport(db,{jobs,schedule:{},policy:{}},now,{windowHours:24});
  const overlap=modelOverlap(db,now);
  const worker=has(db,'operation_heartbeat','operation_policy')?db.prepare(`SELECT h.effective, h.processors, p.parallel, p.paused FROM operation_heartbeat h
    JOIN operation_policy p USING(id,version) WHERE h.id=1 AND h.seen BETWEEN ? AND ?`).get(now-15000,now):null;
  return {hours:24,...pick(c,'peakJobs peakUsers samples p50 p95 running queued completed'),partial:c.partial,
    workerLimit:valid(worker?.effective)?worker.effective:null,
    workerCeiling:valid(worker?.processors)&&worker.processors>0&&!worker.paused?
      Math.min(worker.processors,worker.parallel??worker.processors):null,overlap:overlap?pick(overlap,'width ms'):null};
}

export function operatingSummary(db,now=Date.now(),router=null){
  if(!valid(now)||!Number.isFinite(new Date(now).getTime()))throw Error('invalid time');
  db.exec('SAVEPOINT operating_summary');
  try{
    const date=new Date(now),year=date.getUTCFullYear(),month=date.getUTCMonth();
    const current=Date.UTC(year,month,1),prior=Date.UTC(year,month-1,1),next=Date.UTC(year,month+1,1);
    const events=financeEvents(db);
    const seen=table=>has(db,table)?db.prepare('SELECT observed FROM '+table+' WHERE id=1').get()?.observed:null;
    const latest=seen('finance_web_release'),previous=seen('finance_previous_release');
    return {version:1,asOf:now,months:[billing(db,events,prior,current,now,router),billing(db,events,current,next,now,router)],
      timing:{week:period(db,now-7*day,now),release:period(db,latest,now),
        previous:latest<=now?period(db,previous,latest):null},
      capacity:concurrency(db,now)};
  }finally{db.exec('RELEASE operating_summary')}
}
