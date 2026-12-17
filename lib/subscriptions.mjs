// Server-to-server contract for a trusted billing adapter. The adapter verifies the
// store receipt/provider signature, resolves the user, and sends its latest snapshot.
import {createHmac,timingSafeEqual} from 'node:crypto';
export function subscriptionEvents(db){
  db.exec(`CREATE TABLE IF NOT EXISTS billing_sources(
    provider TEXT NOT NULL, subscription TEXT NOT NULL, user TEXT NOT NULL REFERENCES users(id),
    revision INTEGER NOT NULL, plan TEXT NOT NULL REFERENCES plans(code), until INTEGER NOT NULL,
    PRIMARY KEY(provider,subscription));
    CREATE INDEX IF NOT EXISTS billing_owner ON billing_sources(user,until);
    CREATE TABLE IF NOT EXISTS ai_cash(receipt TEXT PRIMARY KEY, kind TEXT, cents INTEGER, note TEXT, created INTEGER);
    CREATE TABLE IF NOT EXISTS ai_allocations(receipt TEXT PRIMARY KEY REFERENCES ai_cash(receipt),plan TEXT NOT NULL REFERENCES plans(code));
    CREATE TABLE IF NOT EXISTS billing_receipts(provider TEXT,subscription TEXT,revision INTEGER,receipt TEXT UNIQUE, PRIMARY KEY(provider,subscription,revision))`);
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
    if(!d||!['web','apple','google'].includes(d.provider)||typeof d.subscription!=='string'||!d.subscription.length||d.subscription.length>200||
      !Number.isSafeInteger(d.revision)||d.revision<1||!Number.isSafeInteger(d.until)||d.until<0||
      !['Plus','Studio','Business'].includes(d.plan)||typeof d.user!=='string'||!db.prepare('SELECT id FROM users WHERE id=?').get(d.user))reject(400,'invalid');
    const prior=db.prepare('SELECT * FROM billing_sources WHERE provider=? AND subscription=?').get(d.provider,d.subscription);
    if(prior&&prior.user!==d.user)reject(409,'invalid');
    if(prior?.revision===d.revision && (prior.plan!==d.plan||prior.until!==d.until))reject(409,'invalid');
    const payment=d.settlement;
    if(payment&&(!['income','refund'].includes(payment.kind)||payment.currency!=='USD'||typeof payment.id!=='string'||!/^[a-zA-Z0-9._:-]{1,128}$/.test(payment.id)||
      !Number.isSafeInteger(payment.cents)||payment.cents<=0||payment.cents>100000000||
      !Number.isSafeInteger(payment.occurred)||payment.occurred<1577836800000||payment.occurred>Date.now()+300000))reject(400,'invalid');
    db.exec('BEGIN IMMEDIATE');
    try{
      if(payment){
        const receipt=d.provider+'/'+payment.id;
        const existing=db.prepare('SELECT * FROM billing_receipts WHERE receipt=? OR (provider=? AND subscription=? AND revision=?)').all(receipt,d.provider,d.subscription,d.revision);
        if(existing.length){
          const matched=db.prepare('SELECT * FROM ai_cash LEFT JOIN ai_allocations USING(receipt) WHERE receipt=?').get(receipt);
          if(existing.length!==1||existing[0].receipt!==receipt||existing[0].subscription!==d.subscription||
             !matched||(matched.plan!=null&&matched.plan!==d.plan)||matched.cents!==payment.cents||matched.kind!==payment.kind||matched.created!==payment.occurred)reject(409,'invalid');
        }else{
          db.prepare('INSERT INTO billing_receipts VALUES(?,?,?,?)').run(d.provider,d.subscription,d.revision,receipt);
          db.prepare('INSERT INTO ai_cash VALUES(?,?,?,?,?)').run(receipt,payment.kind,payment.cents,d.provider+' · '+d.plan,payment.occurred);
          db.prepare('INSERT INTO ai_allocations VALUES(?,?)').run(receipt,d.plan);
        }
      }
    db.prepare(`INSERT INTO billing_sources VALUES(?,?,?,?,?,?) ON CONFLICT(provider,subscription) DO UPDATE
      SET revision=excluded.revision,plan=excluded.plan,until=excluded.until WHERE excluded.revision>billing_sources.revision`)
      .run(d.provider,d.subscription,d.user,d.revision,d.plan,d.until);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e}
    return {ok:true};
  };
}
