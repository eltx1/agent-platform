import {createHash} from 'node:crypto';
import {readCsv} from './agent-csv.mjs';
import {recordFee} from './subscriptions.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reference=receipt=>digest(['cash',receipt]).slice(0,12);
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const day=ms=>new Date(ms).toISOString().slice(0,10);
const cent=100000000n; // 1e-10 USD units, including the model price proof's residual
export function usd(units){
  if(units==null)return null;
  const digits=(units<0n?-units:units).toString().padStart(11,'0');
  return (units<0n?'-':'')+digits.slice(0,-10)+'.'+digits.slice(-10,-8)+digits.slice(-8).replace(/0+$/,'');
}

// One row per cash entry. A positive processor fee has its own debit in
// ai_cash. The receipt's fee column is evidence, never a second expense.
export const cashJournalSQL=`SELECT c.receipt,c.created,c.kind,c.cents,a.plan,r.provider,r.subscription,b.user owner,
    CASE WHEN r.receipt IS NOT NULL THEN 'settlement' WHEN debit.receipt IS NOT NULL THEN 'fee' ELSE 'manual' END source,
    f.cents fee,st.fingerprint,debit.receipt parent,
    CASE WHEN r.receipt IS NOT NULL AND (b.user IS NULL OR a.plan IS NULL OR c.kind NOT IN ('income','refund')
        OR (f.cents=0 AND f.expense IS NOT NULL)
        OR (f.cents>0 AND (x.kind IS NOT 'expense' OR x.cents IS NOT f.cents OR x.created IS NOT c.created OR xa.plan IS NOT a.plan)))
      OR (debit.receipt IS NOT NULL AND (original.kind IS NULL OR original.created IS NOT c.created OR c.kind IS NOT 'expense'
        OR debit.cents IS NOT c.cents OR originalPlan.plan IS NOT a.plan)) THEN 1 ELSE 0 END broken
  FROM ai_cash c LEFT JOIN ai_allocations a ON a.receipt=c.receipt
    LEFT JOIN billing_receipts r ON r.receipt=c.receipt
    LEFT JOIN billing_sources b ON b.provider=r.provider AND b.subscription=r.subscription
    LEFT JOIN billing_fees f ON f.receipt=r.receipt LEFT JOIN billing_fee_statements st ON st.receipt=f.receipt
    LEFT JOIN ai_cash x ON x.receipt=f.expense LEFT JOIN ai_allocations xa ON xa.receipt=x.receipt
    LEFT JOIN billing_fees debit ON debit.expense=c.receipt LEFT JOIN ai_cash original ON original.receipt=debit.receipt
    LEFT JOIN ai_allocations originalPlan ON originalPlan.receipt=original.receipt`;

export const priceReasons=['held','estimated','unconfirmed','orphan','unmetered','counts','differentTotal','legacyUsage','blocked','identity','rate','cache'];
function modelSummary(db,events,range){
  // Group once within the same monthly snapshot. Each entry has at most one
  // missing-price reason, even when several pieces of evidence are absent.
  const q=db.prepare(`WITH ${events} SELECT entry,priceIssue,priceReason,count(*) calls,count(cost) priced,
    count(*) FILTER(WHERE subscription IS NULL) unassigned,
    count(*) FILTER(WHERE state NOT IN ('actual','legacy')) gaps,
    count(cached) cacheReported,
    count(quote) quoted,count(tariff) tariffed,total(tariff) tariffEstimate,
    sum(quote) nano,sum(cost) micro,sum(residual) tail,
    sum(cost) FILTER(WHERE subscription IS NOT NULL) linked,
    sum(residual) FILTER(WHERE subscription IS NOT NULL) linkedTail FROM detail GROUP BY entry,priceIssue,priceReason`);
  q.setReadBigInts(true);
  const entries=Object.fromEntries(['linked','ledgerOnly','unmatched','task'].map(k=>[k,{calls:0,gaps:0,noPrice:0}]));
  const issues={receipt:0,usage:0,identity:0,rate:0,cache:0},reasons={};
  const m={calls:0n,priced:0n,unassigned:0n,gaps:0n,cacheReported:0n,quoted:0n,tariffed:0n,
    tariffEstimate:0,nano:0n,micro:0n,tail:0n,linked:0n,linkedTail:0n};
  for(const row of q.iterate(range)){
    for(const k of Object.keys(m))m[k]+=row[k]??0n;
    const e=entries[row.entry],n=Number(row.calls);
    e.calls+=n;e.gaps+=Number(row.gaps);
    if(row.priceReason){
      e.noPrice+=n;
      issues[row.priceIssue]+=n;
      reasons[row.priceReason]=(reasons[row.priceReason]??0)+n;
    }
  }
  const known=m.micro*10000n+m.tail;
  const linked=m.linked*10000n+m.linkedTail;
  const complete=!m.gaps&&m.calls===m.priced;
  return {known,linked,complete,coverage:{
    calls:Number(m.calls),priced:Number(m.priced),unassigned:Number(m.unassigned),gaps:Number(m.gaps),
    quoted:Number(m.quoted),routerUSD:usd(m.quoted?m.nano*10n:null),
    tariffed:Number(m.tariffed),tariffEstimate:m.tariffed?m.tariffEstimate:null,
    noPrice:Number(m.calls-m.priced-m.quoted-m.tariffed),
    ledger:entries.linked.calls+entries.ledgerOnly.calls,cacheReported:Number(m.cacheReported),entries,issues,reasons
  }};
}

export function statementReport(db,{start,end,offset},month,now,events,label,pageSize){
  const lines=`WITH lines AS (${cashJournalSQL} WHERE c.created>=? AND c.created<?)`;
  const groups=db.prepare(`${lines} SELECT source,provider,count(*) entries,
      coalesce(sum(cents) FILTER(WHERE kind='income'),0) sales,
      coalesce(sum(cents) FILTER(WHERE kind='refund'),0) refunds,
      coalesce(sum(cents) FILTER(WHERE kind='expense'),0) expense,
      coalesce(sum(fee),0) fees,count(fingerprint) imported,
      count(*) FILTER(WHERE source='settlement' AND fee IS NULL) missingFees,sum(broken) broken
    FROM lines GROUP BY source,provider ORDER BY source,provider`).all(start,end);
  const items=db.prepare(`${lines} SELECT * FROM lines ORDER BY created DESC,receipt LIMIT ? OFFSET ?`)
    .all(start,end,pageSize+1,offset).map(x=>({
      ref:reference(x.receipt),linked:x.parent?reference(x.parent):null,source:x.source,
      provider:x.provider,plan:x.plan,subscription:x.subscription?label(x.provider,x.subscription):null,
      kind:x.kind,cents:x.cents,created:x.created,fee:x.fee,imported:Boolean(x.fingerprint),broken:Boolean(x.broken)
    }));
  const {known,linked,complete,coverage}=modelSummary(db,events,{start,end});
  const invoice=db.prepare('SELECT revision,created,cents FROM ai_invoice_totals WHERE month=? ORDER BY revision DESC LIMIT 1').get(month)??null;
  const bill=invoice?.cents!=null?BigInt(invoice.cents)*cent:null;
  const sum=(key,source)=>groups.filter(x=>!source||x.source===source).reduce((s,x)=>s+BigInt(x[key]),0n);
  const receipts=(sum('sales','settlement')-sum('refunds','settlement'))*cent;
  const fees=sum('fees')*cent;
  const feesDebited=sum('expense','fee')*cent;
  const manual=(sum('sales','manual')-sum('refunds','manual'))*cent;
  const operating=sum('expense','manual')*cent;
  const subscriptionPartial=receipts-fees-linked;
  const ledgerCash=(sum('sales')-sum('refunds')-sum('expense'))*cent;
  const partial=ledgerCash-known;
  const missingFees=Number(sum('missingFees')),broken=Number(sum('broken'));
  const recorded=groups.length>0||coverage.calls>0||bill!=null;
  const selected=bill??(complete?known:null);
  const ready=recorded&&!broken&&!missingFees&&feesDebited===fees&&selected!=null;
  return {items,groups,coverage,invoice,closed:end<=now,recorded,missingFees,broken,
    amountsUSD:{
      receipts:usd(receipts),fees:usd(fees),linkedCost:usd(linked),subscriptionPartial:usd(subscriptionPartial),
      manual:usd(manual),operating:usd(operating),feeDifference:usd(feesDebited-fees),
      otherCost:usd(known-linked),partial:usd(partial),known:usd(known),
      invoice:usd(bill),invoiceRemainder:usd(bill!=null?bill-known:null),
      discrepancy:usd(complete&&bill!=null?bill-known:null),
      net:usd(ready?ledgerCash-selected:null)
    }};
}

// Decimal string to cents. Reject locale ambiguities, signs, exponents and
// sub-cent rounding. Keep the same range as authenticated settlements.
function cents(value){
  if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(value))fail();
  const [dollars,fraction='']=value.split('.');
  const amount=Number(dollars)*100+Number(fraction.padEnd(2,'0'));
  if(amount>100000000)fail();
  return amount;
}

// Preview holds a consistent read snapshot. Apply calls this same comparison
// under BEGIN IMMEDIATE, including the original cash record and prior fee.
export function statementFees(db,user,d,now){
  const {csv,month}=d;
  if(typeof csv!=='string'||Buffer.byteLength(csv)>24000||typeof month!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))fail();
  let rows;
  try{rows=readCsv(csv)}catch{fail()}
  if(rows.length>201||rows[0].length!==6||rows.shift().join(',')!=='provider,transaction_id,day_utc,kind,amount_usd,fee_usd')fail();
  const get=db.prepare(cashJournalSQL+' WHERE c.receipt=? AND r.provider=?');
  const collision=db.prepare('SELECT 1 FROM ai_cash WHERE receipt=?');
  const receipts=new Set(),add=[],matches=[],items=[];
  let feeCents=0,conflicts=0;
  for(const [provider,id,date,kind,total,charge] of rows){
    const receipt=provider+'/'+id,amount=cents(total),fee=cents(charge);
    if(!/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(provider)||!/^[a-z0-9._:-]{1,128}$/i.test(id)||!amount||
      !['income','refund'].includes(kind)||!(/^\d{4}-\d{2}-\d{2}$/.test(date))||date.slice(0,7)!==month||
      !Number.isFinite(Date.parse(date))||day(Date.parse(date))!==date||receipts.has(receipt))fail();
    receipts.add(receipt);
    const match=get.get(receipt,provider);
    matches.push(match??null);
    let status='matched';
    if(!match)status='missing';
    else if(match.broken||match.kind!==kind||day(match.created)!==date||match.cents!==amount||
      (match.fee!=null&&match.fee!==fee)||(!match.fee&&collision.get('fee/'+receipt)))status='conflict';
    else if(match.fee==null){
      status='new';feeCents+=fee;
      add.push([receipt,fee,provider,match.plan,match.created]);
    }
    if(status==='missing'||status==='conflict')conflicts++;
    items.push({row:items.length+2,ref:reference(receipt),status,provider,date,kind,amount,fee,
      recorded:match?{date:day(match.created),kind:match.kind,amount:match.cents,fee:match.fee}:null});
  }
  const version=db.prepare('SELECT version FROM ai_version WHERE n=1').get().version;
  const fingerprint=digest([user.id,month,csv,version,matches]);
  if(d.action==='previewFees')return {items,conflicts,newFees:add.length,feeCents,fingerprint};
  if(d.confirm!==true)fail();
  if(d.fingerprint!==fingerprint||!add.length||conflicts)fail(409,'stale');
  const evidence=db.prepare('INSERT INTO billing_fee_statements VALUES(?,?,?,?)');
  for(const row of add){
    recordFee(db,...row);
    evidence.run(row[0],fingerprint,user.id,now);
  }
  db.exec('UPDATE ai_version SET version=version+1 WHERE n=1');
  return month+'/'+fingerprint;
}
