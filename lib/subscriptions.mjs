// Server-to-server contract for a trusted billing adapter. The adapter verifies the
// store receipt/provider signature, resolves the user, and sends its latest snapshot.
import {createHmac,timingSafeEqual} from 'node:crypto';
export function subscriptionEvents(db){
  db.exec(`CREATE TABLE IF NOT EXISTS billing_sources(
    provider TEXT NOT NULL, subscription TEXT NOT NULL, user TEXT NOT NULL REFERENCES users(id),
    revision INTEGER NOT NULL, plan TEXT NOT NULL REFERENCES plans(code), until INTEGER NOT NULL,
    PRIMARY KEY(provider,subscription));
    CREATE INDEX IF NOT EXISTS billing_owner ON billing_sources(user,until)`);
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
    db.prepare(`INSERT INTO billing_sources VALUES(?,?,?,?,?,?) ON CONFLICT(provider,subscription) DO UPDATE
      SET revision=excluded.revision,plan=excluded.plan,until=excluded.until WHERE excluded.revision>billing_sources.revision`)
      .run(d.provider,d.subscription,d.user,d.revision,d.plan,d.until);
    return {ok:true};
  };
}
