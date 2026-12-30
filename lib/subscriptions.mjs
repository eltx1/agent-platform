// Server-to-server contract for a trusted billing adapter. The adapter verifies the
// store receipt/provider signature, resolves the user, and sends its latest snapshot.
import {createHmac,timingSafeEqual} from 'node:crypto';

export const freePlan='Starter';
// Provider names are part of the authenticated integration contract. Plans,
// prices and the activity of each channel come from the current store.
const adapters=['web','google','apple'];

// Caller owns the transaction. A zero is explicit evidence. Missing fees
// have no row and can be reconciled later against the original settlement.
export function recordFee(db,receipt,cents,provider,plan,occurred){
  const expense=cents?'fee/'+receipt:null;
  if(expense){
    db.prepare("INSERT INTO ai_cash VALUES(?,'expense',?,?,?)").run(expense,cents,provider+' · '+plan+' fee',occurred);
    db.prepare('INSERT INTO ai_allocations VALUES(?,?)').run(expense,plan);
  }
  db.prepare('INSERT INTO billing_fees VALUES(?,?,?)').run(receipt,cents,expense);
}

export function subscriptionEvents(db){
  db.exec(`CREATE TABLE IF NOT EXISTS billing_sources(
    provider TEXT NOT NULL, subscription TEXT NOT NULL, user TEXT NOT NULL REFERENCES users(id),
    revision INTEGER NOT NULL, plan TEXT NOT NULL REFERENCES plans(code), until INTEGER NOT NULL,
    PRIMARY KEY(provider,subscription));
    CREATE INDEX IF NOT EXISTS billing_owner ON billing_sources(user,until);
    CREATE TABLE IF NOT EXISTS ai_cash(receipt TEXT PRIMARY KEY, kind TEXT, cents INTEGER, note TEXT, created INTEGER);
    CREATE TABLE IF NOT EXISTS ai_allocations(receipt TEXT PRIMARY KEY REFERENCES ai_cash(receipt),plan TEXT NOT NULL REFERENCES plans(code));
    CREATE TABLE IF NOT EXISTS billing_receipts(provider TEXT,subscription TEXT,revision INTEGER,receipt TEXT UNIQUE, PRIMARY KEY(provider,subscription,revision));
    CREATE TABLE IF NOT EXISTS billing_fees(
      receipt TEXT PRIMARY KEY REFERENCES billing_receipts(receipt),
      cents INTEGER NOT NULL CHECK(cents>=0),expense TEXT UNIQUE REFERENCES ai_cash(receipt));
    CREATE TABLE IF NOT EXISTS billing_fee_statements(
      receipt TEXT PRIMARY KEY REFERENCES billing_fees(receipt),
      fingerprint TEXT NOT NULL,actor TEXT NOT NULL,created INTEGER NOT NULL)`);
  function reject(status,code){throw Object.assign(new Error(code),{status,code});}
  return async req=>{
    const key=process.env.BILLING_ADAPTER_SECRET;
    if(!key||key.length<32)reject(503,'offline');
    const ts=req.headers['x-platform-time'],sig=req.headers['x-platform-signature'];
    if(!/^\d{10}$/.test(ts)||Math.abs(Date.now()/1000-Number(ts))>300||!(/^[0-9a-f]{64}$/i.test(sig)))reject(403,'forbidden');
    let size=0;const parts=[];
    for await(const chunk of req){size+=chunk.length;if(size>8192)reject(413,'too_large');parts.push(chunk);}
    const raw=Buffer.concat(parts);
    const expected=createHmac('sha256',key).update(ts+'.').update(raw).digest();
    if(!timingSafeEqual(expected,Buffer.from(sig,'hex')))reject(403,'forbidden');
    let d;try{d=JSON.parse(raw);}catch{reject(400,'invalid');}
    if(!d||!adapters.includes(d.provider)||typeof d.subscription!=='string'||!d.subscription.length||d.subscription.length>200||
      !Number.isSafeInteger(d.revision)||d.revision<1||!Number.isSafeInteger(d.until)||d.until<0||
      typeof d.plan!=='string'||d.plan===freePlan||!db.prepare('SELECT 1 FROM plans p JOIN plan_limits l ON l.plan=p.code WHERE p.code=?').get(d.plan)||
      typeof d.user!=='string'||!db.prepare('SELECT id FROM users WHERE id=?').get(d.user))reject(400,'invalid');
    const payment=d.settlement;
    const fee=payment?.feeCents;
    if(fee!==undefined&&(!Number.isSafeInteger(fee)||fee<0||fee>100000000))reject(400,'invalid');
    if(payment&&(!['income','refund'].includes(payment.kind)||payment.currency!=='USD'||typeof payment.id!=='string'||!/^[a-zA-Z0-9._:-]{1,128}$/.test(payment.id)||
      !Number.isSafeInteger(payment.cents)||payment.cents<=0||payment.cents>100000000||
      !Number.isSafeInteger(payment.occurred)||payment.occurred<1577836800000||payment.occurred>Date.now()+300000))reject(400,'invalid');
    db.exec('BEGIN IMMEDIATE');
    try{
      const prior=db.prepare('SELECT * FROM billing_sources WHERE provider=? AND subscription=?').get(d.provider,d.subscription);
      if(prior&&prior.user!==d.user)reject(409,'invalid');
      if(prior?.revision===d.revision && (prior.plan!==d.plan||prior.until!==d.until))reject(409,'invalid');
      if(payment){
        const receipt=d.provider+'/'+payment.id;
        const existing=db.prepare('SELECT * FROM billing_receipts WHERE receipt=? OR (provider=? AND subscription=? AND revision=?)').all(receipt,d.provider,d.subscription,d.revision);
        if(existing.length){
          const matched=db.prepare('SELECT * FROM ai_cash LEFT JOIN ai_allocations USING(receipt) WHERE receipt=?').get(receipt);
          const priorFee=db.prepare(`SELECT cents,fingerprint FROM billing_fees
            LEFT JOIN billing_fee_statements USING(receipt) WHERE receipt=?`).get(receipt);
          // A replay of the original fee-less webhook is still legitimate
          // after a supplementary statement. Conflicting amounts never are.
          if(priorFee?.cents!==fee&&!(fee===undefined&&priorFee?.fingerprint))reject(409,'invalid');
          if(existing.length!==1||existing[0].receipt!==receipt||existing[0].subscription!==d.subscription||
             !matched||(matched.plan!=null&&matched.plan!==d.plan)||matched.cents!==payment.cents||matched.kind!==payment.kind||matched.created!==payment.occurred)reject(409,'invalid');
        }else{
          db.prepare('INSERT INTO billing_receipts VALUES(?,?,?,?)').run(d.provider,d.subscription,d.revision,receipt);
          db.prepare('INSERT INTO ai_cash VALUES(?,?,?,?,?)').run(receipt,payment.kind,payment.cents,d.provider+' · '+d.plan,payment.occurred);
          const allocate=db.prepare('INSERT INTO ai_allocations VALUES(?,?)');
          allocate.run(receipt,d.plan);
          // Gross cash and processor fees are separate signed facts. Missing
          // fee evidence must remain distinguishable from an explicit zero.
          if(fee!==undefined)recordFee(db,receipt,fee,d.provider,d.plan,payment.occurred);
        }
      }
      const applied=db.prepare(`INSERT INTO billing_sources VALUES(?,?,?,?,?,?) ON CONFLICT(provider,subscription) DO UPDATE
      SET revision=excluded.revision,plan=excluded.plan,until=excluded.until WHERE excluded.revision>billing_sources.revision`)
      .run(d.provider,d.subscription,d.user,d.revision,d.plan,d.until);
      if(applied.changes && d.until>Date.now())db.prepare('DELETE FROM requests WHERE user=? AND plan=?').run(d.user,d.plan);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e}
    return {ok:true};
  };
}

// Count current entitlements independently from money received. A trial, a
// manual assignment or an unpriced plan is never a cash receipt.
export function subscriptionSummary(db,now=Date.now()){
  const d=new Date(now),start=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1);
  const stats=db.prepare(`SELECT count(*) AS subscribers,
    count(CASE WHEN lastUntil<=? THEN 1 END) AS endingSoon,
    count(CASE WHEN n>1 THEN 1 END) AS overlaps,
    count(m.user) AS overridden
    FROM (SELECT user,count(*) n,max(until) lastUntil FROM billing_sources WHERE until>? GROUP BY user) s
    LEFT JOIN memberships m ON m.user=s.user AND (m.until IS NULL OR m.until>?)`).get(now+7*86400000,now,now);
  const channels=db.prepare(`WITH stores(provider) AS (
      SELECT value FROM json_each(?) UNION SELECT provider FROM billing_sources UNION SELECT provider FROM payments),
    payments AS (SELECT provider,sum(CASE WHEN kind='income' THEN cents ELSE 0 END) AS sales,
      sum(CASE WHEN kind='refund' THEN cents ELSE 0 END) AS refunded
      FROM billing_receipts JOIN ai_cash USING(receipt) WHERE created BETWEEN ? AND ? GROUP BY provider)
    SELECT provider,coalesce(sales,0) sales,coalesce(refunded,0) refunded,
      (SELECT count(DISTINCT user) FROM billing_sources b WHERE b.provider=stores.provider AND until>?) AS active
    FROM stores LEFT JOIN payments USING(provider) ORDER BY provider`).all(JSON.stringify(adapters),start,now,now);
  return {...stats,start,channels,adapterKeyConfigured:(process.env.BILLING_ADAPTER_SECRET?.length??0)>=32};
}

// The user's identity is always provided by the authenticated request. Never
// forward provider IDs, transaction references or internal ledger notes.
export function mySubscriptions(db,owner,now=Date.now()){
  const active=db.prepare(`SELECT provider,plan,until FROM billing_sources
    WHERE user=? AND until>? ORDER BY until DESC LIMIT 20`).all(owner,now);
  const payments=db.prepare(`SELECT r.provider,a.plan,c.kind,c.cents,c.created
    FROM billing_sources s JOIN billing_receipts r USING(provider,subscription)
    JOIN ai_cash c USING(receipt) LEFT JOIN ai_allocations a USING(receipt)
    WHERE s.user=? AND c.created<=? ORDER BY c.created DESC,c.rowid DESC LIMIT 20`).all(owner,now);
  return {active,payments};
}
